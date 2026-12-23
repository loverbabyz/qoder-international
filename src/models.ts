/**
 * Live model catalog retrieval from the local Qoder CLI.
 *
 * Ported from dsh-agent-sdk-bridge/src/models.ts for the international edition.
 * One short-lived query sends the SDK's `get_models` control request; the answer
 * stays fresh for a TTL and concurrent callers share one in-flight fetch.
 * Account-added models (`source` user/custom) are dropped at this one layer.
 */

import type { ModelInfo } from '@qoder-ai/qoder-agent-sdk'
import { cliConflictMessage, cliFailureText, foreignCliOverride, resolveQoderCli } from './cli'
import { cliOptions, resetDaemon, withSdk, type QoderSdkModule } from './sdk'

/** How long a fetched catalog stays fresh. */
export const DEFAULT_MODEL_CACHE_TTL_MS = 5 * 60_000
/** Give up on one CLI catalog fetch after this long. */
export const DEFAULT_FETCH_TIMEOUT_MS = 20_000

/** One catalog reading. */
export interface ModelSnapshot {
  at: number
  models: readonly ModelInfo[]
  error?: string
}

/** Streaming prompt that never yields, so no model turn runs during the fetch. */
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

/** Keep only the subscription's official models. */
function officialOnly(models: readonly ModelInfo[]): readonly ModelInfo[] {
  return models.filter((model) => model.source !== 'user' && model.source !== 'custom')
}

/** Cached model catalog reader. */
export class QoderModels {
  private cached: ModelSnapshot | undefined
  private inflight: { epoch: number; promise: Promise<ModelSnapshot> } | undefined
  private failure: string | undefined
  private epoch = 0

  constructor(
    private readonly override?: () => string,
    private readonly ttlMs: number = DEFAULT_MODEL_CACHE_TTL_MS,
    private readonly timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
  ) {}

  private cliOverride(): string | undefined {
    const value = this.override?.()
    return value === undefined || value.length === 0 ? undefined : value
  }

  /** Raw live entries; the stale snapshot when a refresh fails, else nothing. */
  async read(fresh = false): Promise<ModelSnapshot> {
    if (!fresh && this.cached !== undefined && Date.now() - this.cached.at < this.ttlMs) return this.cached
    const startEpoch = this.epoch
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

  /** Drop the cached catalog so the next read goes back to the CLI. */
  invalidate(): void {
    this.cached = undefined
    this.failure = undefined
    this.epoch += 1
    this.inflight = undefined
  }

  get error(): string | undefined {
    return this.failure
  }

  private async fetch(): Promise<ModelSnapshot> {
    const at = Date.now()
    try {
      const conflict = foreignCliOverride()
      if (conflict !== undefined) throw new Error(cliConflictMessage())
      if (resolveQoderCli(this.cliOverride() === undefined ? {} : { override: this.cliOverride() }) === undefined) {
        throw new Error(cliConflictMessage())
      }
      const first = await withSdk(sdk => this.readModels(sdk))
      if (first.length > 0) return { at, models: officialOnly(first) }
      // An empty catalogue is what a daemon answers after its credential went
      // stale. Reset once so the replacement reads the credentials now.
      await resetDaemon()
      const retried = await withSdk(sdk => this.readModels(sdk))
      return { at, models: officialOnly(retried.length > 0 ? retried : first) }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      this.failure = cliFailureText(detail)
      // A failed refresh keeps serving the last good list.
      return { at, models: officialOnly(this.cached?.models ?? []), error: this.failure }
    }
  }

  private async readModels(sdk: QoderSdkModule): Promise<readonly ModelInfo[]> {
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
      // On SDK 1.0.58 a `get_models` call made before any account lookup answers
      // an empty list, so the account is read first and its uid passed along.
      const account = await withTimeout(q.accountInfo(), this.timeoutMs).catch(() => undefined)
      const uid = account?.userId
      const models = await withTimeout(
        q.getAvailableModels(uid === undefined ? {} : { uid }),
        this.timeoutMs,
      )
      if (models.length > 0) return models
      // Still empty: ask the CLI for its on-disk copy, then the server copy.
      for (const strategy of ['cache', 'live'] as const) {
        const fallback = await withTimeout(
          q.getAvailableModels({ ...uid === undefined ? {} : { uid }, fetchStrategy: strategy }),
          this.timeoutMs,
        ).catch(() => [] as ModelInfo[])
        if (fallback.length > 0) return fallback
      }
      return []
    } finally {
      await q.close().catch(() => undefined)
    }
  }
}
