import type { Browser } from "#imports"
import type { ProxyResponse } from "@/types/proxy-fetch"
import { AUTH_COOKIE_PATTERNS } from "@read-frog/definitions"
import { browser, storage } from "#imports"
import { env } from "@/env"
import { fetchWithSessionToken, onSessionCookiesChange } from "@/utils/auth/safari-session"
import { bytesToBase64 } from "@/utils/base64"
import { AUTH_CACHE_GROUP_KEY, DEFAULT_PROXY_CACHE_TTL_MS } from "@/utils/constants/proxy-fetch"
import { createLogger } from "@/utils/logging/logger"
import { onMessage } from "@/utils/message"
import { SessionCacheGroupRegistry } from "../../utils/session-cache/session-cache-group-registry"
import { noteConfigSyncSessionChange } from "./config-sync"
import { forgetMaimemoToken } from "./connected-apps"
import { clearDifficultWordsSignedOut, noteDifficultWordsAccount } from "./difficult-words"
import { clearHostedAiStatusCache } from "./hosted-ai-status"
import { clearTTSPlanCache } from "./tts-synthesize"

const log = createLogger("background/proxy-fetch")

// Last-seen auth cookie values, kept in session storage so the comparison
// survives service-worker restarts (cleared with the browser session)
const AUTH_COOKIE_LAST_SEEN_KEY = "session:proxyFetchAuthCookieLastSeen"

export function proxyFetch() {
  // Simplified: No need for in-memory Map, CacheRegistry handles everything
  async function getSessionCache(groupKey: string) {
    return await SessionCacheGroupRegistry.getCacheGroup(groupKey)
  }

  // Global cache invalidation function
  async function invalidateAllCache() {
    log.debug("Invalidating all cache")
    await SessionCacheGroupRegistry.clearAllCacheGroup()
  }

  // Auth-scoped cache invalidation: session cookie changes only affect the auth group
  async function invalidateAuthCache() {
    const sessionCache = await getSessionCache(AUTH_CACHE_GROUP_KEY)
    // The hosted-AI verdict is per identity (guest vs signed-in vs Ultra) but
    // carries no identity to check itself against, so it rides this hook rather
    // than keying on a user id — reading one in the background costs a
    // get-session round trip, the very traffic this listener exists to avoid.
    clearTTSPlanCache()
    // Maimemo's access token is the signed-in account's too.
    forgetMaimemoToken()
    await Promise.all([
      sessionCache.clear(),
      clearHostedAiStatusCache(),
      clearDifficultWordsSignedOut(),
    ])
  }

  // Listen for cookie changes to invalidate auth-related cache
  if (browser.cookies?.onChanged) {
    browser.cookies.onChanged.addListener(async (changeInfo?: Browser.cookies.CookieChangeInfo) => {
      // Safari calls this with no argument (webkit.org/b/267514), so there's no
      // telling which cookie changed. It watches its own way, below.
      if (!changeInfo) return

      const { cookie, removed, cause } = changeInfo
      // Check if it's an auth-related cookie for monitored domains
      if (
        !cookie.domain ||
        !env.WXT_AUTH_COOKIE_DOMAINS.some((domain: string) => cookie.domain.includes(domain))
      ) {
        return
      }
      // Check against defined auth cookie patterns
      if (!AUTH_COOKIE_PATTERNS.some((name) => cookie.name.includes(name))) {
        return
      }

      // A cookie re-set fires two events: an "overwrite" removal followed by an
      // add. Only the add carries the new value, so skip the overwrite half —
      // otherwise every server-side cookie refresh double-invalidates the cache.
      if (removed && cause === "overwrite") {
        return
      }

      const lastSeenKey = `${cookie.domain}|${cookie.name}`
      const newValue = removed ? undefined : cookie.value

      try {
        const lastSeen =
          (await storage.getItem<Record<string, string>>(AUTH_COOKIE_LAST_SEEN_KEY)) ?? {}
        // Same token re-issued (e.g. expiry extended): session identity didn't
        // change, so the cached session is still valid — don't invalidate, or
        // every get-session response would evict the cache it just filled.
        if (!removed && lastSeen[lastSeenKey] === newValue) {
          return
        }
        if (newValue === undefined) {
          delete lastSeen[lastSeenKey]
        } else {
          lastSeen[lastSeenKey] = newValue
        }
        await storage.setItem(AUTH_COOKIE_LAST_SEEN_KEY, lastSeen)
      } catch (error) {
        // Can't tell whether the token changed — invalidate to stay correct
        log.warn("Could not read last-seen auth cookie state", { error })
      }

      // `name`, not `cookieName`: a key with "cookie" in it is redacted, and these
      // names are fixed and public (the value is never logged).
      log.info("Auth cookie changed, invalidating auth cache", {
        name: cookie.name,
        domain: cookie.domain,
        removed,
        cause,
      })
      invalidateAuthCache().catch((error) =>
        log.error("Failed to invalidate auth cache", { error }),
      )
      // Only here, not on a granted permission below: the account is the same then.
      void noteDifficultWordsAccount()
      noteConfigSyncSessionChange()
    })
  }

  // Safari reads the session cookies again whenever any cookie changes, and
  // does what the listener above does when they are not the ones it last saw.
  if (import.meta.env.BROWSER === "safari") {
    onSessionCookiesChange(() => {
      invalidateAuthCache().catch((error) =>
        log.error("Failed to invalidate auth cache", { error }),
      )
      void noteDifficultWordsAccount()
      noteConfigSyncSessionChange()
    })
  }

  // A host permission granted after the fact — from our own prompt, or from the
  // browser's extension settings — leaves no trace the cookie listener above can
  // see, because no cookie changed. All that changed is that the very next
  // get-session will finally carry the session cookie, so the "signed out"
  // verdict cached while the permission was missing has to go. Without this the
  // user grants access and still sees Guest until the browser session ends.
  if (browser.permissions?.onAdded) {
    browser.permissions.onAdded.addListener((permissions) => {
      if (!permissions.origins?.length) return

      log.info("Host permission granted, invalidating auth cache", {
        origins: permissions.origins,
      })
      invalidateAuthCache().catch((error) =>
        log.error("Failed to invalidate auth cache", { error }),
      )
    })
  }

  // Lets the grant flow clear the cache and *know* it happened before refetching
  // the session — onAdded above races the refetch, this does not.
  onMessage("invalidateAuthCache", async () => {
    await invalidateAuthCache()
  })

  // Proxy cross-origin fetches for content scripts and other contexts
  onMessage("backgroundFetch", async (message): Promise<ProxyResponse> => {
    log.debug("Background fetch", { data: message.data })

    const {
      url,
      method,
      headers,
      body,
      credentials,
      redirect,
      cacheConfig,
      responseType = "text",
    } = message.data

    const {
      enabled: cacheEnabled = false,
      groupKey: cacheGroupKey = "default",
      ttl: cacheTtl = DEFAULT_PROXY_CACHE_TTL_MS,
    } = cacheConfig ?? {}

    async function getCached(
      reqMethod: string,
      targetUrl: string,
    ): Promise<ProxyResponse | undefined> {
      if (!cacheEnabled) return undefined

      const sessionCache = await getSessionCache(cacheGroupKey)
      return await sessionCache.get(reqMethod, targetUrl, cacheTtl)
    }

    async function setCached(
      reqMethod: string,
      targetUrl: string,
      resp: ProxyResponse,
      clearCountAtRequest: number,
    ): Promise<void> {
      if (!cacheEnabled) return

      const sessionCache = await getSessionCache(cacheGroupKey)
      await sessionCache.set(reqMethod, targetUrl, resp, clearCountAtRequest)
    }

    async function invalidateCache(groupKey?: string): Promise<void> {
      log.debug("Invalidate cache", { groupKey })
      if (groupKey) {
        const sessionCache = await getSessionCache(groupKey)
        await sessionCache.clear()
      } else {
        await invalidateAllCache()
      }
    }

    const finalMethod = (method ?? "GET").toUpperCase()

    // Check cache for GET requests
    if (finalMethod === "GET" && cacheEnabled) {
      const cached = await getCached(finalMethod, url)
      if (cached) return cached
    }

    // Aggressive mode: pre-clear cache before mutations to avoid race with subsequent GETs
    if (finalMethod !== "GET") {
      await invalidateCache(cacheGroupKey)
    }

    const clearCount = cacheEnabled ? (await getSessionCache(cacheGroupKey)).clearCount : 0

    // In Safari a request to the API carries the session itself.
    const response = await (import.meta.env.BROWSER === "safari" ? fetchWithSessionToken : fetch)(
      url,
      {
        method: finalMethod,
        headers: headers ? new Headers(headers) : undefined,
        body,
        credentials: credentials ?? "include",
        redirect,
      },
    )

    const responseHeaders: [string, string][] = [...response.headers.entries()]
    const responseBody =
      responseType === "base64"
        ? bytesToBase64(new Uint8Array(await response.arrayBuffer()))
        : await response.text()

    const result = {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
      body: responseBody,
      bodyEncoding: responseType,
    }

    log.debug("Response without cache", { result })

    // Handle caching based on response
    if (cacheEnabled) {
      if (finalMethod === "GET") {
        // For auth requests: 401/403 implies session invalid -> clear cache
        if (result.status === 401 || result.status === 403) {
          await invalidateCache(cacheGroupKey)
        }
        // Only cache successful GET responses
        else if (result.status >= 200 && result.status < 300) {
          await setCached(finalMethod, url, result, clearCount)
        }
      } else {
        // For auth mutations: only invalidate cache if mutation succeeded
        if (result.status >= 200 && result.status < 300) {
          await invalidateCache(cacheGroupKey)
        }
      }
    }

    return result
  })
}
