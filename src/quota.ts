/**
 * Normalizing what the CLI reports into the shapes the panel draws.
 *
 * Ported from dsh-agent-sdk-bridge/src/quota.ts: Qoder reports plan, add-on and
 * organization credit buckets; percentages are computed from the same
 * used/total numbers the cards print, so the progress bar cannot contradict
 * the figures beside it.
 */

import type { AccountInfo, ModelInfo, UsageInfo } from '@qoder-ai/qoder-agent-sdk'
import type { AccountSummary, ModelSummary, QoderSnapshot, QuotaWindow } from './protocol'
import { installedCliVersion, resolveQoderCli } from './cli'
import type { UsageSnapshot } from './usage'

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

const clampPercent = (value: number): number => Math.round(Math.max(0, Math.min(100, value)))

/** Whether a timestamp is the upstream "never expires" sentinel. */
function neverExpires(ms: unknown): boolean {
  return !finite(ms) || ms <= 0 || ms > Date.now() + 50 * 365 * 24 * 3600 * 1000
}

/** Epoch milliseconds -> epoch seconds, dropping sentinels and past values. */
function resetSeconds(ms: unknown): number | undefined {
  if (neverExpires(ms)) return undefined
  const seconds = Math.floor((ms as number) / 1000)
  return seconds > 0 ? seconds : undefined
}

/** The used/total/remaining figures one credit bucket normalizes to. */
function bucketFigures(bucket: {
  total?: number
  used?: number
  remaining?: number
  unit?: string
} | undefined): Pick<QuotaWindow, 'remainingPercent' | 'remaining' | 'total' | 'used' | 'unit'> {
  if (bucket === undefined) return {}
  const total = finite(bucket.total) && bucket.total > 0 ? bucket.total : undefined
  const remaining = finite(bucket.remaining)
    ? Math.max(0, bucket.remaining)
    : total !== undefined && finite(bucket.used) ? Math.max(0, total - bucket.used) : undefined
  const figures: Pick<QuotaWindow, 'remainingPercent' | 'remaining' | 'total' | 'used' | 'unit'> = {}
  if (remaining !== undefined) figures.remaining = remaining
  if (total !== undefined) figures.total = total
  if (finite(bucket.used)) figures.used = bucket.used
  else if (total !== undefined && remaining !== undefined) figures.used = Math.max(0, total - remaining)
  if (typeof bucket.unit === 'string' && bucket.unit.length > 0) figures.unit = bucket.unit
  if (remaining !== undefined && total !== undefined) figures.remainingPercent = clampPercent(remaining / total * 100)
  return figures
}

/** The account identity a reading is scoped by. */
export function accountSummary(account: AccountInfo | undefined): AccountSummary | undefined {
  if (account === undefined) return undefined
  const summary: AccountSummary = {}
  if (typeof account.email === 'string' && account.email.length > 0) summary.email = account.email
  if (typeof account.name === 'string' && account.name.length > 0) summary.name = account.name
  if (typeof account.userId === 'string' && account.userId.length > 0) summary.userId = account.userId
  if (typeof account.organizationName === 'string' && account.organizationName.length > 0) {
    summary.organizationName = account.organizationName
  }
  if (typeof account.subscriptionType === 'string' && account.subscriptionType.length > 0) {
    summary.subscriptionType = account.subscriptionType
  }
  return Object.keys(summary).length > 0 ? summary : undefined
}

/** Qoder: plan quota, add-on quota and the organization resource package. */
export function qoderQuotaWindows(snapshot: UsageSnapshot): QuotaWindow[] {
  const usage: UsageInfo | undefined = snapshot.usage
  if (usage === undefined || usage === null) return []
  const windows: QuotaWindow[] = []
  const plan = bucketFigures(usage.userQuota)
  if (Object.keys(plan).length > 0) {
    const resetsAt = resetSeconds(usage.expiresAt)
    windows.push({ id: 'plan', ...plan, ...resetsAt !== undefined ? { resetsAt } : {} })
  }
  const addon = bucketFigures(usage.addOnQuota)
  if (Object.keys(addon).length > 0) windows.push({ id: 'addon', ...addon })
  const org = usage.orgResourcePackage
  if (org !== undefined && org.available !== false) {
    const figures = bucketFigures({ ...org, total: org.cap })
    if (Object.keys(figures).length > 0) windows.push({ id: 'org', ...figures })
  }
  return windows
}

/** The compact model list the panel draws. */
export function modelSummaries(models: readonly ModelInfo[]): ModelSummary[] {
  return models
    .filter((model) => model.isEnabled !== false && model.source !== 'user' && model.source !== 'custom')
    .map((model) => ({
      id: model.value,
      name: model.displayName.length > 0 ? model.displayName : model.value,
      ...model.description.length > 0 ? { description: model.description } : {},
      ...typeof model.priceFactor === 'number' && Number.isFinite(model.priceFactor)
        ? { priceFactor: model.priceFactor }
        : {},
      ...model.isDefault === true ? { isDefault: true } : {},
      ...model.isVl === true ? { isVl: true } : {},
    }))
}

/** Compose the panel's account snapshot from one quota reading. */
export function buildSnapshot(usage: UsageSnapshot, cliOverride?: string): QoderSnapshot {
  const lookup = cliOverride === undefined || cliOverride.length === 0 ? {} : { override: cliOverride }
  const cli = resolveQoderCli(lookup)
  return {
    at: usage.at,
    cli: cli === undefined
      ? null
      : {
          path: cli.path,
          ...installedCliVersion(lookup) === undefined ? {} : { version: installedCliVersion(lookup) },
        },
    ...accountSummary(usage.account) === undefined ? {} : { account: accountSummary(usage.account) },
    signedIn: usage.account !== undefined || usage.usage !== undefined,
    quotas: qoderQuotaWindows(usage),
    ...usage.error === undefined ? {} : { error: usage.error },
  }
}
