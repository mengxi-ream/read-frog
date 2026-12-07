/** Why a request to the cloud did not go through. */
export type ConfigSyncFailureKind =
  /** 401: not signed in, as far as the server can tell. */
  | "signed_out"
  /** `CONFIG_SYNC_SUBSCRIPTION_REQUIRED`: the plan does not include sync. */
  | "subscription"
  /** `CONFIG_SYNC_RATE_LIMITED`: wait for `resetAt`. */
  | "rate_limited"
  /** `CONFIG_SYNC_CLIENT_OUTDATED`: not until the extension is updated. */
  | "outdated"
  /** `CONFIG_SYNC_DATASET_CHANGED`: the cloud's data was reset since the base. */
  | "dataset_changed"
  /** Anything else: offline, a server error. Tried again later. */
  | "failed"

export class ConfigSyncRequestError extends Error {
  readonly kind: ConfigSyncFailureKind
  /** For `rate_limited`: when the server takes requests again (ms since epoch). */
  readonly resetAt?: number

  constructor(kind: ConfigSyncFailureKind, options: { resetAt?: number; cause?: unknown } = {}) {
    super(`Settings sync request failed: ${kind}`, { cause: options.cause })
    this.name = "ConfigSyncRequestError"
    this.kind = kind
    this.resetAt = options.resetAt
  }
}

/**
 * The config kept changing while a sync was landing in it: each change was
 * noted and the landing worked out again on it, until the landing gave up.
 * The sync fails, and waits as after any failure; the landing, left marked,
 * is done again at the next sync.
 */
export class ConfigChangedDuringSyncError extends Error {
  constructor() {
    super("The config changed while a sync was landing")
    this.name = "ConfigChangedDuringSyncError"
  }
}
