import type {
  MangaBlock,
  MangaCanvasDraw,
  MangaPatch,
  MangaQuotaExceededData,
  MangaUsage,
} from "@read-frog/api-contract"

/**
 * The port a page's manga translation talks to the background over (background/manga). The
 * background makes every API call: a content script's oRPC client can't read a stream, and
 * the background keeps the account's token bucket for every tab. A port and not one message
 * per page, so the background can tell the page where a page stands in the line, and so its
 * work on the pages of a closed tab ends with the tab.
 */
export const MANGA_PORT_NAME = "manga"

/**
 * The port a page may read one of its pictures over, by itself, while it is open
 * (background/manga/read-leave.ts). The page sends a `MangaReadRequest`, and is answered `true`
 * once it may.
 */
export const MANGA_READ_PORT_NAME = "manga-read"

export interface MangaReadRequest {
  url: string
  /** The page's origin. */
  page: string
}

/**
 * What an `<img>` in Chrome asks for. Every fetch of a page's picture sends this, from the
 * background and from the page alike, so a site that picks the format by it sends every reader
 * the same file, whatever their browser: one page, one fingerprint, one cache entry.
 */
export const MANGA_IMAGE_ACCEPT = "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8"

/** What a tab remembers of manga translation, for the next page in it. */
export interface MangaTabMemory {
  /**
   * The host it is on for: its next page starts with it. It stays so when it only stopped for now,
   * after failures or with no page of the allowance left.
   */
  on: string | null
  /**
   * The credit is spent, or fewer pages are left than a strip counts: on whatever site, the next
   * page would turn it on, only to be refused.
   */
  ranOut: boolean
  /**
   * The patterns of the reader's list that had a page the reader turned it off on, or it can't work
   * on. No page they have starts by itself: what is a site is for the list to say, as several may
   * share a domain, and one may have many.
   */
  off: string[]
}

/** What came of manga translation on a page. */
export interface MangaTabChange {
  /** `ended`: the account can't use it any more. */
  kind: "on" | "off" | "ranOut" | "ended"
  host: string
  /** The patterns of the reader's list that have the page. */
  listedAs: string[]
}

/** A picture's server that sends nothing for this long isn't going to. */
export const MANGA_FETCH_TIMEOUT_MS = 30_000

export interface MangaPictureSize {
  width: number
  height: number
}

/** A picture's file, and its size: zero for one that the server doesn't read. */
export interface MangaPictureFile extends MangaPictureSize {
  base64: string
}

/** A picture the background fetches for a page, and what it needs to ask as the page would. */
export interface MangaPictureAddress {
  url: string
  /** The page's origin, or `file://` for a local page. */
  page: string
  /** The Referer to ask with; "" for none. */
  referrer: string
  /** The page's whole address, for a server that refuses the picture without it. */
  wholeReferrer?: string
}

/**
 * Where a page's picture comes from. The background fetches a `url` itself; `bytes` are a file
 * the page got hold of, as the site served it (a `blob:` picture, or one only the page may
 * read), one that the background fetched for it before it shows that, or else a PNG of the pixels
 * it shows; a `canvas` page is the files a site's reader drew from, and how it drew them. `shown`
 * is the size of the picture the page shows, for its file to be held against: a server may give
 * another one, and no error, to who isn't to have it.
 */
export type MangaSourceRequest =
  | ({ kind: "url"; shown: MangaPictureSize } & MangaPictureAddress)
  | { kind: "bytes"; base64: string; shown?: MangaPictureSize }
  | {
      kind: "canvas"
      width: number
      height: number
      /** Each file's bytes, base64. */
      sources: string[]
      draws: MangaCanvasDraw[]
    }

export type MangaPortRequest =
  | {
      type: "translate"
      id: string
      source: MangaSourceRequest
      targetLanguage: string
      /** Its place in the line: 0 for the page being read, 1 for others on screen, then by distance. */
      priority: number
    }
  | { type: "priority"; id: string; priority: number }
  /**
   * `force` stops the page whatever it is doing: the reader closed it, or it is gone from where
   * it was shown, and nothing more is heard of it. Otherwise the reader moved on: a page already
   * uploading is let finish, and one still to go is dropped, which the page is told (`dropped`).
   */
  | { type: "cancel"; id: string; force: boolean }
  /** Keeps a Chrome service worker awake while pages wait in its line. */
  | { type: "ping" }

export interface MangaPageResult {
  /** The size the boxes and patches are in. */
  width: number
  height: number
  patches: MangaPatch[]
  blocks: MangaBlock[]
}

/** Why a page's picture can't be sent. */
export interface MangaReadFailure {
  /**
   * `refused`: its server doesn't give it to us, with `status`: a 200 came with another picture.
   * `unreachable`: it didn't come this time, for the network or a server in trouble. `unusable`:
   * nothing in it can be sent: a format the server doesn't read, a canvas past the contract's
   * limits or one that can't be read back.
   */
  reason: "refused" | "unreachable" | "unusable"
  status: number | null
}

export type MangaFailure =
  | { kind: "signedOut" }
  | { kind: "restricted" }
  | { kind: "quota"; data: MangaQuotaExceededData }
  /** The account's Built-in AI credit is spent, which pays for a page's translation. */
  | { kind: "credit"; resetAt: string | null }
  /** The server can't read the picture: trying again won't help. */
  | { kind: "rejected" }
  /**
   * The background couldn't get the picture that way: the page may have another. Its place in the
   * line is kept for a while, for a `translate` with the same `id`; a `cancel` gives it up, and
   * isn't answered.
   */
  | ({ kind: "unreadable" } & MangaReadFailure)
  /**
   * Left as it is: an animated picture, or, as `isLayer`, one that is no page, and may lie over
   * one: a placeholder, one too small, one with nothing to see in it.
   */
  | { kind: "skipped"; isLayer: boolean }
  /** Let go of, and the server isn't at work on it: it wasn't sent, or was refused for the rate. */
  | { kind: "dropped" }
  /** Waited too long for its turn. */
  | { kind: "busy" }
  | { kind: "failed" }

export type MangaPortResponse =
  /** Waiting its turn in the token bucket, which comes at `startsAt` (ms since the epoch). */
  | { type: "queued"; id: string; startsAt: number }
  | { type: "working"; id: string }
  | { type: "result"; id: string; result: MangaPageResult }
  | { type: "failure"; id: string; failure: MangaFailure }

/** What turning manga translation on found: whether the account may, and how much is left. */
export type MangaPrepareResult =
  | { kind: "ok"; usage: MangaUsage }
  | { kind: "signedOut" }
  | { kind: "restricted" }
  /** The server couldn't tell: it is let try, and each page then says. */
  | { kind: "unknown" }

/** A tab's manga translation, as the popup shows it. */
export interface MangaTabState {
  /**
   * A reading page of a supported site, or one that looks like a chapter, and an account the
   * server lets use manga translation.
   */
  available: boolean
  enabled: boolean
  /**
   * The site is on the reader's list: its manga is translated as it opens, but where none of our
   * rules works, only once the reader had the site adapted.
   */
  startsByItself: boolean
  /** The reader had this site adapted: it can be undone from the popup. */
  adapted: boolean
}

/**
 * What came of adapting to a site none of our rules works on. `started`: the reader said the
 * framed pictures are the pages; `declined`: they said no, or closed the question; `translated`:
 * its first page was; `blocked`: the site keeps its pictures from us; `unreadable`: it draws or
 * cuts its pages in a way that can't be read, which the reader was told.
 */
export type MangaAdaptation = "started" | "declined" | "translated" | "blocked" | "unreadable"
