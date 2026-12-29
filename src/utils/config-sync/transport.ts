import type { ConfigSyncTransport } from "./engine"
import type { ExtensionORPCClient } from "@/utils/orpc/client-context"
import { ORPCError } from "@orpc/client"
import { ConfigSyncRequestError } from "./errors"

/** What a failed request means for sync. */
export function toConfigSyncRequestError(error: unknown): ConfigSyncRequestError {
  if (error instanceof ConfigSyncRequestError) return error
  if (error instanceof ORPCError) {
    switch (error.code) {
      case "CONFIG_SYNC_SUBSCRIPTION_REQUIRED":
        return new ConfigSyncRequestError("subscription", { cause: error })
      case "CONFIG_SYNC_RATE_LIMITED": {
        const value = (error.data as { resetAt?: unknown } | undefined)?.resetAt
        const resetAt = typeof value === "string" ? Date.parse(value) : Number.NaN
        return new ConfigSyncRequestError("rate_limited", {
          resetAt: Number.isFinite(resetAt) ? resetAt : undefined,
          cause: error,
        })
      }
      case "CONFIG_SYNC_CLIENT_OUTDATED":
        return new ConfigSyncRequestError("outdated", { cause: error })
      case "CONFIG_SYNC_DATASET_CHANGED":
        return new ConfigSyncRequestError("dataset_changed", { cause: error })
      case "UNAUTHORIZED":
        return new ConfigSyncRequestError("signed_out", { cause: error })
      default:
        break
    }
    switch (error.status) {
      case 401:
        return new ConfigSyncRequestError("signed_out", { cause: error })
      case 426:
        return new ConfigSyncRequestError("outdated", { cause: error })
      case 429:
        return new ConfigSyncRequestError("rate_limited", { cause: error })
      default:
        break
    }
  }
  return new ConfigSyncRequestError("failed", { cause: error })
}

async function send<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request()
  } catch (error) {
    throw toConfigSyncRequestError(error)
  }
}

/** The cloud, through the background's oRPC client. */
export function createOrpcConfigSyncTransport(client: ExtensionORPCClient): ConfigSyncTransport {
  return {
    pull: (input) => send(() => client.configSync.pull(input)),
    push: (input) => send(() => client.configSync.push(input)),
  }
}
