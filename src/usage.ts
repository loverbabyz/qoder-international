/**
 * Account quota and usage, read through the CLI's own control protocol.
 *
 * Ported from dsh-agent-sdk-bridge/src/usage.ts for the international edition.
 * The SDK exposes `getUsageInfo()`, which asks the CLI to query the account's
 * quota endpoint with the credentials the CLI already holds. One short-lived
 * query is enough: no model turn runs, and the answer is cached so opening the
 * panel repeatedly does not spawn a CLI on every render. Failures are returned,
 * not thrown: a panel that cannot read the quota must still render.
 */

import type { AccountInfo, UsageInfo } from '@qoder-ai/qoder-agent-sdk'
import { cliConflictMessage, cliFailureText, foreignCliOverride, resolveQoderCli } from './cli'
import { cliOptions, resetDaemon, withSdk, type QoderSdkModule } from './sdk'

/** How long one quota reading stays fresh. */
export const DEFAULT_USAGE_CACHE_TTL_MS = 60_000
/** Upper bound on one quota round trip. */
export const DEFAULT_USAGE_TIMEOUT_MS = 20_000

/** One quota reading, successful or not. */
export interface UsageSnapshot {
  /** When the reading was taken, epoch milliseconds. */
  at: number
  usage?: UsageInfo
  account?: AccountInfo
  error?: string
  /** Whether this edition's CLI is absent from the machine right now. */
  cliMissing?: boolean
}

/** Streaming prompt that never yields, so no model turn runs during the read. */
async function* inertInput(): AsyncGenerator<never> {
  await new Promise<never>(() => {})
}

/** Rejects after `ms` when the promise has not settled. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => { reject(new Error(`qoder request timed out after ${ms}ms`)) }, ms)
    promise.then(
      (value) => { clearTimeout(timer); resolve(value) },
      (error: unknown) => { clearTimeout(timer); reject(error) },
    )
  })
}

/** Cached quota reader. */
export class QoderUsage {
  private cached: UsageSnapshot | undefined
  private inflight: { epoch: number; promise: Promise<UsageSnapshot> } | undefined
  /** Bumped by {@link invalidate}: a fetch started before a sign-in is stale. */
  private epoch = 0

  constructor(
    private readonly override?: () => string,
    private readonly ttlMs: number = DEFAULT_USAGE_CACHE_TTL_MS,
    private readonly timeoutMs: number = DEFAULT_USAGE_TIMEOUT_MS,
  ) {}

  /** The CLI path override from Settings, if any. */
  private cliOverride(): string | undefined {
    const value = this.override?.()
    return value === undefined || value.length === 0 ? undefined : value
  }

  /**
   * Read the quota, or serve the cached reading while it is still fresh.
   *
   * @param fresh - ignore the cache; the panel's refresh button.
   */
  async read(fresh = false): Promise<UsageSnapshot> {
    // An uninstalled CLI makes every cached number describe a machine state
    // that no longer exists. Answer that before the cache is consulted.
    if (resolveQoderCli(this.cliOverride() === undefined ? {} : { override: this.cliOverride() }) === undefined) {
      this.cached = undefined
      return this.missingCli()
    }
    const startEpoch = this.epoch
    if (!fresh && this.cached !== undefined && Date.now() - this.cached.at < this.ttlMs) return this.cached
    let entry = this.inflight
    if (entry === undefined || entry.epoch !== startEpoch) {
      const promise = this.fetch()
      entry = { epoch: startEpoch, promise }
      this.inflight = entry
      const settled = entry
      const clear = (): void => {
        if (this.inflight === settled) this.inflight = undefined
      }
      void promise.then(clear, clear)
    }
    const snapshot = await entry.promise
    if (startEpoch === this.epoch) this.cached = snapshot
    return snapshot
  }

  /** Drop the cached reading, including any fetch that started before now. */
  invalidate(): void {
    this.cached = undefined
    this.epoch += 1
    this.inflight = undefined
  }

  /** The reading for a machine whose CLI is not installed. */
  private missingCli(): UsageSnapshot {
    return { at: Date.now(), cliMissing: true, error: cliConflictMessage() }
  }

  private async fetch(): Promise<UsageSnapshot> {
    const at = Date.now()
    try {
      const conflict = foreignCliOverride()
      if (conflict !== undefined) {
        return { at, cliMissing: true, error: cliConflictMessage() }
      }
      const snapshot = await withSdk(sdk => this.readSnapshot(sdk, at))
      // No quota reading at all is the signature of a daemon that started
      // before the credential was refreshed, replaced or removed. Reset once
      // and read again; the second reading stands even when it is signed
      // out, because the first may carry an account the daemon still held.
      if (snapshot.usage !== undefined || snapshot.cliMissing === true) return snapshot
      await resetDaemon()
      return withSdk(sdk => this.readSnapshot(sdk, at))
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      const missingCli = /ENOENT|not found|Cannot find package|Qoder SDK 不可用/i.test(detail)
      return {
        at,
        error: missingCli ? '未检测到可用的 qodercli，请先安装并登录后再读取额度。' : cliFailureText(detail),
      }
    }
  }

  private async readSnapshot(sdk: QoderSdkModule, at: number): Promise<UsageSnapshot> {
    const q = sdk.query({
      prompt: inertInput(),
      options: {
        ...cliOptions(),
        auth: sdk.qodercliAuth(),
        tools: [],
        allowedTools: [],
        settingSources: [],
        maxTurns: 1,
      },
    })
    try {
      const usage = await withTimeout(q.getUsageInfo(), this.timeoutMs)
      // Account identity is secondary: a CLI that predates the control request
      // still delivers the quota, and the card simply omits the account line.
      const account = await withTimeout(q.accountInfo(), this.timeoutMs).catch(() => undefined)
      // No usage and no account is the signed-out reading, not a failure.
      return {
        at,
        ...usage === null || usage === undefined
          ? account === undefined ? {} : { error: 'CLI 未返回额度信息' }
          : { usage },
        ...account === undefined ? {} : { account },
      }
    } finally {
      await q.close().catch(() => undefined)
    }
  }
}
