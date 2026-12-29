/**
 * Settings sync ("云端自动同步"): the settings of this extension, with its AI
 * actions and API providers, kept in step between the browsers one Read Frog
 * account is signed in on. The cloud merges; each device reports what its
 * user changed and when. See `engine.ts` for how one sync runs.
 */

/**
 * The version of the sync format this build reads and writes. It is not the
 * config's schema version: the sync format is defined here, only grows, and
 * goes up only when this build starts writing a value an older build would
 * misread. A record that needs a higher one is kept as it is, with nothing of
 * it pushed, until the build is updated (`isLockedRecord`).
 */
export const CONFIG_SYNC_FORMAT = 1

/** The app whose copy of the settings this extension syncs. */
export const CONFIG_SYNC_APP = "extension" as const

/** Where the sync state lives: never in the config, which is exported, reset and synced to Drive. */
export const CONFIG_SYNC_STATE_STORAGE_KEY = "configSync"

/** A synced setting the user changed is pushed this long after the last change. */
export const CONFIG_SYNC_PUSH_DELAY_MS = 5_000
/** Opening the popup or the options page syncs, unless a sync finished this recently. */
export const CONFIG_SYNC_OPEN_MIN_INTERVAL_MS = 60_000
/** The periodic sync. */
export const CONFIG_SYNC_INTERVAL_MINUTES = 15
/** The first retry after a failure; each next one waits twice as long, up to the cap. */
export const CONFIG_SYNC_RETRY_BASE_MS = 60_000
export const CONFIG_SYNC_RETRY_MAX_MS = 60 * 60_000
/** After the server said the plan does not include sync, how often to look again on its own. */
export const CONFIG_SYNC_PLAN_RECHECK_MS = 24 * 60 * 60_000

/**
 * Push rounds in one sync. A round sends every change there is, in as many
 * pushes as the limits need; another round goes when the answers leave
 * something to push (a `gone` record goes again whole, a reset dataset takes
 * every record again, a pull or the user brought more). The cap only stops a
 * sync that keeps finding work.
 */
export const CONFIG_SYNC_MAX_PUSH_ROUNDS = 8

/** The 15-minute alarm. Created only when missing, so a restart never moves it. */
export const CONFIG_SYNC_INTERVAL_ALARM = "config-sync-interval"
/** When a failed sync, or one the server asked to wait, goes again. */
export const CONFIG_SYNC_RETRY_ALARM = "config-sync-retry"
/**
 * A pushed change that is due, for when the background stopped before its
 * 5-second timer ran out. Alarms run 30 seconds out at the soonest.
 */
export const CONFIG_SYNC_DUE_ALARM = "config-sync-due"
export const CONFIG_SYNC_ALARM_MIN_DELAY_MS = 30_000

/**
 * The records the pages hold back as needing an update (`locked.ts`), by
 * record key, for the pages that run or list them. Kept apart from the sync
 * state, which holds every record's base and is too big to read for this.
 */
export const CONFIG_SYNC_LOCKED_STORAGE_KEY = "configSyncLocked"
