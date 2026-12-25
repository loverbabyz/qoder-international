/**
 * The Qoder SDK module and the one daemon it keeps alive.
 *
 * Ported from dsh-agent-sdk-bridge/src/sdk.ts. Every Qoder SDK routes all
 * queries through one process-wide daemon initialized with the first query's
 * launch configuration (CLI path, interpreter, environment) and pinned to it
 * for the life of the process. The plugin worker is long-lived, so a CLI
 * update, a settings change or a credential refresh can leave the daemon on a
 * configuration that no longer applies; a conflict is repaired with the SDK's
 * own `shutdownDaemon()` instead of being reported.
 */

import type * as QoderSdk from '@qoder-ai/qoder-agent-sdk'
import type { QoderCliOptions } from './cli'
import { qoderCliOptions } from './cli'

/** The subset of the Qoder SDK surface this plugin uses, as one module type. */
export type QoderSdkModule = typeof QoderSdk

/** One frozen launch configuration and the string that identifies it. */
interface Pinned {
  options: QoderCliOptions
  signature: string
}

let pinned: Pinned | undefined
let cliOverride = ''
let modulePromise: Promise<QoderSdkModule> | undefined
/** Resets in flight, so a query cannot start against a daemon being stopped. */
let resetting: Promise<void> | undefined

/** Describe a launch configuration as a comparable string. */
function signatureOf(options: QoderCliOptions): string {
  const env = Object.entries(options.env ?? {})
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return JSON.stringify({
    path: options.pathToQoderCLIExecutable ?? null,
    executable: options.executable ?? null,
    env,
  })
}

/**
 * Point the next query at a CLI chosen in Settings.
 *
 * A changed path is a changed daemon configuration: the pin is dropped and the
 * running daemon stopped, so the next query initializes against the new CLI.
 */
export async function setCliOverride(path: string): Promise<void> {
  if (path === cliOverride) return
  cliOverride = path
  pinned = undefined
  await resetDaemon()
}

/** This edition's launch configuration, computed once per process. */
export function cliOptions(): QoderCliOptions {
  if (pinned !== undefined) return pinned.options
  const options = qoderCliOptions(cliOverride)
  pinned = { options, signature: signatureOf(options) }
  return options
}

/** Import the SDK; a missing package is reported in context. */
async function importSdk(): Promise<QoderSdkModule> {
  try {
    return await import('@qoder-ai/qoder-agent-sdk') as QoderSdkModule
  } catch (error) {
    // Let a later read retry: the package may be placed while the worker runs.
    modulePromise = undefined
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`Qoder SDK 不可用（@qoder-ai/qoder-agent-sdk）：${detail}`)
  }
}

/** Load the SDK. One module instance for the process's lifetime. */
export function loadSdk(): Promise<QoderSdkModule> {
  if (resetting !== undefined) return resetting.then(() => loadSdk())
  if (modulePromise === undefined) {
    const held = importSdk()
    modulePromise = held
    held.catch(() => {
      if (modulePromise === held) modulePromise = undefined
    })
  }
  return modulePromise
}

/** Upper bound on stopping the daemon: the SDK's own stop has none. */
const SHUTDOWN_TIMEOUT_MS = 10_000

/**
 * Stop the daemon, giving up once the SDK's stop has not settled: it first
 * waits for a start still in progress, and a start can stall.
 */
function stopDaemon(sdk: QoderSdkModule): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, SHUTDOWN_TIMEOUT_MS)
    const settle = (): void => {
      clearTimeout(timer)
      resolve()
    }
    Promise.resolve().then(() => sdk.shutdownDaemon()).then(settle, settle)
  })
}

/** Stop the daemon so the next query starts a clean one. */
export async function resetDaemon(): Promise<void> {
  pinned = undefined
  const held = modulePromise
  if (held === undefined) return
  const sdk = await held.catch(() => undefined)
  if (sdk === undefined) {
    modulePromise = undefined
    return
  }
  await stopDaemon(sdk)
}

/** Whether an error is the SDK's daemon refusing a different configuration. */
export function isDaemonConflict(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return text.includes('DaemonConfigurationConflictError')
    || text.includes('Global daemon is already initialized with different options')
}

/** Run one idempotent SDK operation, repairing a stale daemon once. */
export async function withSdk<T>(run: (sdk: QoderSdkModule) => Promise<T>): Promise<T> {
  try {
    return await run(await loadSdk())
  } catch (error) {
    if (!isDaemonConflict(error)) throw error
    await resetDaemon()
    return await run(await loadSdk())
  }
}

/** Serialize daemon resets so two repairs do not race. */
export function resetSdk(): Promise<void> {
  const previous = resetting ?? Promise.resolve()
  const next = previous.then(() => resetDaemon()).catch(() => undefined)
  resetting = next
  void next.finally(() => {
    if (resetting === next) resetting = undefined
  })
  return next
}
