import { browser } from "#imports"
import { createLogger } from "@/utils/logging/logger"
import { MANGA_IMAGE_ACCEPT } from "@/utils/manga/protocol"

const log = createLogger("background/manga/fetch-image")

/** Session rules of ours are numbered from here, out of the way of any other rule. */
const REFERER_RULE_ID_BASE = 7_340_000
const REFERER_RULE_ID_SPAN = 1000
let nextRefererRuleId = 0

export class MangaImageFetchError extends Error {
  constructor(readonly status: number | null) {
    super(status === null ? "The picture could not be fetched" : `The picture answered ${status}`)
    this.name = "MangaImageFetchError"
  }

  /** The picture's server doesn't give it to us: a 4xx, but for those that pass by themselves. */
  get refused(): boolean {
    const { status } = this
    return status !== null && status >= 400 && status < 500 && ![408, 425, 429].includes(status)
  }
}

function canSetReferer(): boolean {
  // Safari applies no header rule to an extension's own requests (WebKit bug 253696).
  return (
    import.meta.env.BROWSER !== "safari" &&
    typeof browser.declarativeNetRequest?.updateSessionRules === "function"
  )
}

/**
 * Sends the page's address as the Referer of our one request for `url`, for as long as it
 * runs: many manga sites refuse a picture asked for without it, to keep other sites from
 * showing it. The rule matches that one address, asked for by the extension itself (its own
 * origin, no tab), so no request of a page or of another extension; it is gone when the
 * request ends. Without the permission, or where the rule can't apply (Safari), the picture is
 * fetched without it, and a site that wants it then refuses: the page falls back to reading
 * the picture itself, and failing that, says the site keeps its pictures from extensions.
 */
async function withReferer<T>(url: string, referrer: string, run: () => Promise<T>): Promise<T> {
  if (!canSetReferer()) return await run()
  const id = REFERER_RULE_ID_BASE + (nextRefererRuleId++ % REFERER_RULE_ID_SPAN)
  try {
    await browser.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [id],
      addRules: [
        {
          id,
          priority: 1,
          action: {
            type: "modifyHeaders",
            requestHeaders: [{ header: "referer", operation: "set", value: referrer }],
          },
          condition: {
            // `|` anchors both ends: this URL only. It is ASCII once parsed.
            urlFilter: `|${new URL(url).href}|`,
            requestMethods: ["get"],
            resourceTypes: ["xmlhttprequest"],
            tabIds: [-1],
            // The extension's own origin: its id in Chrome, its per-install uuid in Firefox.
            initiatorDomains: [new URL(browser.runtime.getURL("/")).host],
          },
        },
      ],
    })
  } catch (error) {
    log.warn("Could not set the Referer for a picture", { error })
    return await run()
  }
  try {
    return await run()
  } finally {
    void browser.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] }).catch(() => {})
  }
}

/** The picture at `url` as the site serves it, asked for as the page at `referrer` would. */
export async function fetchMangaImage(
  url: string,
  referrer: string,
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  return await withReferer(url, referrer, async () => {
    try {
      const response = await fetch(url, {
        credentials: "include",
        headers: { Accept: MANGA_IMAGE_ACCEPT },
        signal,
      })
      if (!response.ok) throw new MangaImageFetchError(response.status)
      return new Uint8Array(await response.arrayBuffer())
    } catch (error) {
      if (signal.aborted || error instanceof MangaImageFetchError) throw error
      throw new MangaImageFetchError(null)
    }
  })
}
