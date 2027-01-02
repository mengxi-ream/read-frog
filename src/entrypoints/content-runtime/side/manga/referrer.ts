/** The policies by which a browser tells another site's server the page's whole address. */
const TELLS_ALL = /^(?:unsafe-url|always|no-referrer-when-downgrade)$/i
/** A browser cuts an address longer than this down to its origin. */
const MAX_REFERRER_LENGTH = 4096

/** Whether the browser tells another site no more than the page's origin, whatever the policy. */
function tellsLess(): boolean {
  // Brave has the build for Chrome.
  return ["firefox", "safari"].includes(import.meta.env.BROWSER) || "brave" in navigator
}

/** The policy the page's markup sets, if any; one a site sends as a header can't be read. */
function pagePolicy(): string {
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="referrer" i]')
  return [...metas].at(-1)?.content ?? ""
}

/**
 * The policy of an `<img>` as it is written: `referrerPolicy` is empty for the old name of one, by
 * which some browsers still go.
 */
export function writtenPolicy(image?: HTMLImageElement): string {
  return image?.getAttribute("referrerpolicy") ?? ""
}

/**
 * The policy for `refererFor`, which isn't quite the browser's: an old name on the `<img>` goes unseen,
 * and the page's counts with spaces around it too.
 */
function policyFor(image?: HTMLImageElement): string {
  return image?.referrerPolicy || pagePolicy().trim().toLowerCase()
}

/**
 * The Referer for a picture at `url`, "" for none. As the browser sends it with this page's own
 * request: the page's address to its own origin; but no more than its origin to another, even
 * where the page's policy lets more out, as that one's logs have no business with what is read,
 * or with a token in the address. Some servers refuse the picture then: see `wholeReferrerFor`.
 * A local page has none to send.
 */
export function refererFor(url: string, image?: HTMLImageElement): string {
  const { origin, pathname, protocol, search } = window.location
  if (protocol === "file:") return ""
  const policy = policyFor(image)
  if (policy === "no-referrer" || policy === "never") return ""
  if (new URL(url).origin !== origin) return policy === "same-origin" ? "" : `${origin}/`
  const originOnly = policy === "origin" || policy === "strict-origin"
  return originOnly ? `${origin}/` : origin + pathname + search
}

/**
 * The page's whole address, where the browser sends that with the page's own request for a picture
 * on another site's server: that one then learns nothing from us that it isn't told already.
 * Undefined where it is told less, and from https to http, where by some policies it would be told.
 */
export function wholeReferrerFor(url: string, image?: HTMLImageElement): string | undefined {
  if (tellsLess()) return undefined
  const { origin, pathname, protocol, search } = window.location
  const picture = new URL(url)
  const isInTheOpen = protocol === "https:" && picture.protocol !== "https:"
  if (protocol === "file:" || picture.origin === origin || isInTheOpen) return undefined
  const whole = origin + pathname + search
  // Nothing is trimmed: with a space beside it, the name is none to a browser.
  const policy = writtenPolicy(image) || pagePolicy()
  const isTold = TELLS_ALL.test(policy) && whole.length <= MAX_REFERRER_LENGTH
  return isTold ? whole : undefined
}
