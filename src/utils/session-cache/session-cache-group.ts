import type { ProxyResponse } from "@/types/proxy-fetch"
import { storage } from "#imports"
import { DEFAULT_PROXY_CACHE_TTL_MS } from "@/utils/constants/proxy-fetch"
import { createLogger } from "@/utils/logging/logger"

const log = createLogger("session-cache/session-cache-group")

interface CacheMetadata extends Record<string, unknown> {
  timestamp: number
}

type CachedItem = ProxyResponse

/** How many times each group was cleared since this background started. */
const clearCounts = new Map<string, number>()

// TODO: solve race condition of cache group registry
export class SessionCache {
  private prefix: string
  private keysListKey: `session:${string}`
  private isInitialized = false

  constructor(groupKey: string = "default") {
    this.prefix = `cache_${groupKey}`
    this.keysListKey = `session:${this.prefix}__meta_keys` as const
  }

  /** Read it before a request goes out and pass it to `set` with the answer. */
  get clearCount(): number {
    return clearCounts.get(this.prefix) ?? 0
  }

  private makeKey(reqMethod: string, targetUrl: string) {
    return `session:${this.prefix}_${reqMethod.toUpperCase()}_${targetUrl}` as const
  }

  private async ensureKeysListInitialized(): Promise<void> {
    if (this.isInitialized) return

    const existing = await storage.getItem<string[]>(this.keysListKey)
    if (existing === null) {
      await storage.setItem(this.keysListKey, [])
    }
    this.isInitialized = true
  }

  async get(
    reqMethod: string,
    targetUrl: string,
    ttl: number = DEFAULT_PROXY_CACHE_TTL_MS,
  ): Promise<ProxyResponse | undefined> {
    try {
      const key = this.makeKey(reqMethod, targetUrl)
      const [item, metadata] = await Promise.all([
        storage.getItem<CachedItem>(key),
        storage.getMeta<CacheMetadata>(key),
      ])

      if (!item || !metadata) {
        return undefined
      }

      if (Date.now() - metadata.timestamp > ttl) {
        await this.delete(reqMethod, targetUrl)
        return undefined
      }

      log.debug("Cache hit", { reqMethod, targetUrl })
      return item
    } catch (error) {
      log.error("Get error", { error })
      return undefined
    }
  }

  /**
   * Keeps nothing if the group was cleared after `clearCountAtRequest` was read: the
   * answer is to a question from before the clear. A get-session sent just before a
   * sign-in would otherwise keep the reader signed out for the whole TTL.
   */
  async set(
    reqMethod: string,
    targetUrl: string,
    response: ProxyResponse,
    clearCountAtRequest: number,
  ): Promise<void> {
    if (this.clearCount !== clearCountAtRequest) return
    try {
      await this.ensureKeysListInitialized()

      const key = this.makeKey(reqMethod, targetUrl)
      const now = Date.now()

      // Set cache item and metadata in parallel
      await Promise.all([
        storage.setItem(key, response),
        storage.setMeta<CacheMetadata>(key, {
          timestamp: now,
        }),
      ])

      // Track this key for group clearing
      const keysList = (await storage.getItem<string[]>(this.keysListKey)) || []
      if (!keysList.includes(key)) {
        keysList.push(key)
        await storage.setItem(this.keysListKey, keysList)
      }

      // A clear that ran between the writes above may have missed this key.
      if (this.clearCount !== clearCountAtRequest) {
        await this.delete(reqMethod, targetUrl)
        return
      }

      log.debug("Cache set", { reqMethod, targetUrl })
    } catch (error) {
      log.error("Set error", { error })
    }
  }

  async delete(reqMethod: string, targetUrl: string): Promise<void> {
    try {
      await this.ensureKeysListInitialized()

      const key = this.makeKey(reqMethod, targetUrl)

      // Remove both data and metadata in parallel
      await Promise.all([storage.removeItem(key), storage.removeMeta(key)])

      // Remove from keys list
      const keysList = (await storage.getItem<string[]>(this.keysListKey)) || []
      const updatedKeysList = keysList.filter((k) => k !== key)
      await storage.setItem(this.keysListKey, updatedKeysList)
    } catch (error) {
      log.error("Delete error", { error })
    }
  }

  async clear(): Promise<void> {
    clearCounts.set(this.prefix, this.clearCount + 1)
    try {
      await this.ensureKeysListInitialized()

      // Get all tracked keys for this group
      const keysList = (await storage.getItem<string[]>(this.keysListKey)) || []

      if (keysList.length > 0) {
        // Use bulk removal for better performance
        await storage.removeItems(
          keysList.map((key) => ({
            key: key as any,
            options: { removeMeta: true }, // Also remove metadata
          })),
        )
      }

      // Clear the keys list itself
      await storage.removeItem(this.keysListKey)
      this.isInitialized = false // Reset initialization flag

      log.debug("Cleared cache", { count: keysList.length })
    } catch (error) {
      log.error("Clear error", { error })
    }
  }
}
