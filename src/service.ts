/**
 * One account service for the worker: the quota reader, the model catalog
 * reader and the CLI path chosen in Settings, combined into what the panel asks
 * for.
 */

import type { ModelsSnapshot, QoderSnapshot } from './protocol'
import { QoderModels } from './models'
import { buildSnapshot, modelSummaries } from './quota'
import { setCliOverride } from './sdk'
import { QoderUsage } from './usage'

export class QoderAccountService {
  private override = ''
  private readonly usage: QoderUsage
  private readonly models: QoderModels

  constructor() {
    this.usage = new QoderUsage(() => this.override)
    this.models = new QoderModels(() => this.override)
  }

  /** Apply the `cliPath` setting. A changed path resets the SDK daemon. */
  async setCliPath(path: string): Promise<void> {
    if (path === this.override) return
    this.override = path
    this.usage.invalidate()
    this.models.invalidate()
    await setCliOverride(path)
  }

  /** The account and quota reading; `fresh` skips the worker's cache. */
  async account(fresh = false): Promise<QoderSnapshot> {
    return buildSnapshot(await this.usage.read(fresh), this.override)
  }

  /** The account's live model catalog; `fresh` skips the worker's cache. */
  async modelList(fresh = false): Promise<ModelsSnapshot> {
    const snapshot = await this.models.read(fresh)
    return {
      models: modelSummaries(snapshot.models),
      ...snapshot.error === undefined ? {} : { error: snapshot.error },
    }
  }
}
