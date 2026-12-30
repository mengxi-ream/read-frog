import type { Browser } from "#imports"
import type { MangaPictureAddress } from "@/utils/manga/protocol"
import { browser } from "#imports"
import { createLogger } from "@/utils/logging/logger"
import { MANGA_IMAGE_ACCEPT } from "@/utils/manga/protocol"
import { readPictureFile } from "@/utils/manga/read-picture-file"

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

  /**
   * The picture's server doesn't give it to us: a 4xx, but for those that pass by themselves, or
   * a 200 with another picture (`prepareMangaPage`).
   */
  get refused(): boolean {
    const { status } = this
    if (status === 200) return true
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
 * Sends `referrer` as the Referer of our one request for `url`, for as long as it runs: many
 * manga sites refuse a picture asked for without it, to keep other sites from showing it. The
 * rule matches that one address, asked for by the extension itself (its own origin, no tab), so
 * no request of a page or of another extension; it is gone when this returns. Without the
 * permission, or where the rule can't apply (Safari), the picture is fetched without it, and a
 * site that wants it then refuses: the page falls back to reading the picture itself, and
 * failing that, says the site keeps its pictures from extensions.
 */
async function withReferer<T>(url: string, referrer: string, run: () => Promise<T>): Promise<T> {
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
    await browser.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] }).catch(() => {})
  }
}

/**
 * The site a host belongs to, by its name: "manga.example" for "img.manga.example". A name of
 * up to three letters before a country's two is taken for a part of the ending, as in "co.jp":
 * where it isn't, two hosts of one site count as two sites, and cookies stay home. No other
 * ending that sites share is known, such as "github.io": those sites count as one.
 */
function siteOf(host: string): string {
  const labels = host.split(".")
  if (/^[\d.]+$|:/.test(host) || labels.length < 3) return host
  const [second, top] = labels.slice(-2) as [string, string]
  return labels.slice(top.length === 2 && second.length <= 3 ? -3 : -2).join(".")
}

/** This computer, or the network it is on, as far as the host's name tells. */
function isPrivateHost(host: string): boolean {
  return (
    /^(?:127|10|192\.168|169\.254|172\.(?:1[6-9]|2\d|3[01]))\.[\d.]+$/.test(host) ||
    /^\[(?:::1?|f[cde].*|::ffff:.*)\]$/.test(host) ||
    // A name with no dot, such as "nas", is looked up in the network only.
    /^(?:0\.0\.0\.0|[^.:]+|.*\.(?:localhost|local|internal|lan))$/.test(host)
  )
}

/**
 * How the background may ask for a picture at `url` for a page of the origin `page`; null when
 * it may not. The page names the address, and the background reaches further than a page does:
 * a hostile one would have it ask elsewhere in the reader's name, and learn from how that went.
 * So cookies go to the page's own site only, as `siteOf` tells sites apart, and a page from
 * outside the reader's network can't name a host that is plainly inside it. One that only turns
 * out to be there is asked all the same, but not with the cookies the reader has there: a public
 * name for an address in the network, which no name shows, and a redirect into it, whose answer
 * is then dropped.
 */
function credentialsFor(url: string, page: string): RequestCredentials | null {
  const picture = new URL(url)
  const { hostname } = new URL(page)
  if (!/^https?:$/.test(picture.protocol)) return null
  if (isPrivateHost(picture.hostname) && !isPrivateHost(hostname)) return null
  return siteOf(picture.hostname) === siteOf(hostname) ? "include" : "omit"
}

/**
 * Whether the pages of `tab` have the cookies the background has. A private window has its own, and
 * so has a Firefox container; in a Firefox that always browses privately, the background is private
 * too.
 */
function sharesCookies(tab: Browser.tabs.Tab | undefined): boolean {
  // Firefox alone has `cookieStoreId`, which isn't in Chrome's types.
  const { incognito, cookieStoreId } = (tab ?? {}) as {
    incognito?: boolean
    cookieStoreId?: string
  }
  return (
    incognito === browser.extension.inIncognitoContext &&
    !cookieStoreId?.startsWith("firefox-container-")
  )
}

/** The picture's file as its site serves it to the page, which is in `tab`. */
export async function fetchMangaImage(
  { url, page, referrer }: MangaPictureAddress,
  tab: Browser.tabs.Tab | undefined,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const allowed = credentialsFor(url, page)
  if (!allowed) throw new Error("Not a picture's address")
  // A site that wants cookies then refuses, and the page tries to read the picture itself.
  const credentials = sharesCookies(tab) ? allowed : "omit"

  async function ask(): Promise<Uint8Array<ArrayBuffer>> {
    try {
      const file = await readPictureFile(async (unlessSilent) => {
        const options = { headers: { Accept: MANGA_IMAGE_ACCEPT }, signal: unlessSilent }
        let response = await fetch(url, {
          ...options,
          credentials,
          redirect: "manual",
        })
        if (response.type === "opaqueredirect") {
          // To wherever the site says: the cookies were for the address the page named.
          response = await fetch(url, { ...options, credentials: "omit" })
          if (!credentialsFor(response.url, page)) throw new MangaImageFetchError(null)
        }
        if (!response.ok) throw new MangaImageFetchError(response.status)
        return response
      }, signal)
      return new Uint8Array(await file.arrayBuffer())
    } catch (error) {
      if (signal?.aborted || error instanceof MangaImageFetchError) throw error
      throw new MangaImageFetchError(null)
    }
  }

  if (!referrer || !canSetReferer()) return await ask()
  try {
    return await withReferer(url, referrer, ask)
  } catch (error) {
    // A site may have its pages send none by a header, which doesn't show in the page, because
    // its pictures' host refuses every other site's.
    if (error instanceof MangaImageFetchError && error.refused) return await ask()
    throw error
  }
}
