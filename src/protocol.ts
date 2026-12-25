// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
// Shapes here are plain JSON: the panel never imports SDK types.

/** One normalized quota bucket, ported from dsh-agent-sdk-bridge. */
export interface QuotaWindow {
  /** 'plan', 'addon' or 'org'. */
  id: string
  /** Whole percent still available. */
  remainingPercent?: number
  remaining?: number
  total?: number
  used?: number
  unit?: string
  /** Reset/expiry in epoch SECONDS. */
  resetsAt?: number
}

/** Signed-in account identity, when the CLI reports it. */
export interface AccountSummary {
  email?: string
  name?: string
  userId?: string
  organizationName?: string
  subscriptionType?: string
}

/** One live model entry from the subscription catalog. */
export interface ModelSummary {
  id: string
  name: string
  description?: string
  /** Credit multiplier; 0 means free. */
  priceFactor?: number
  isDefault?: boolean
  isVl?: boolean
}

/** What the panel shows: one reading of the Qoder account and its quota. */
export interface QoderSnapshot {
  /** When the reading was taken, epoch milliseconds. */
  at: number
  /** The CLI answering, or null when none is installed. */
  cli: { path: string; version?: string } | null
  account?: AccountSummary
  signedIn: boolean
  quotas: QuotaWindow[]
  error?: string
}

/** One model catalog reading. */
export interface ModelsSnapshot {
  models: ModelSummary[]
  error?: string
}

/** How one sign-in attempt ended, in words the panel shows as they are. */
export interface LoginResult {
  ok: boolean
  message: string
}

declare module 'orca' {
  interface PluginRequests {
    /**
     * The current account and quota; `fresh` skips the worker's cache.
     * `accountChanged` reports a sign-out or account switch made outside the
     * plugin, so the worker stops the SDK daemon, which may still hold the
     * previous credentials, before reading.
     */
    'qoder.account': { input: { fresh?: boolean; accountChanged?: boolean }; output: QoderSnapshot }
    /** The account's live model catalog; `fresh` skips the worker's cache. */
    'qoder.models': { input: { fresh?: boolean }; output: ModelsSnapshot }
    /**
     * Start `qodercli login`. Resolves once the CLI printed its authorization
     * link, or with null when it ended without printing one; the outcome
     * arrives as `qoder.login.finished`.
     */
    'qoder.login': { input: Record<string, never>; output: { url: string | null } }
    /** End the sign-in attempt in progress. */
    'qoder.login.cancel': { input: Record<string, never>; output: { cancelled: boolean } }
  }
  interface PluginPanelEvents {
    /** Posted after a background or command-line refresh. */
    'qoder.updated': { snapshot: QoderSnapshot }
    /** Posted when a sign-in attempt ends. */
    'qoder.login.finished': LoginResult
  }
}
