/** The policies by which a browser tells every server the page's whole address. */
const TELLS_ALL = /^(?:unsafe-url|always|no-referrer-when-downgrade)$/
/** These tell another site no more than the page's origin, whatever the policy. */
const BROWSERS_THAT_TELL_LESS = ["firefox", "safari"]
/** A browser cuts an address longer than this down to its origin. */
const MAX_REFERRER_LENGTH = 4096

/** The policy the page's markup sets, if any; one a site sends as a header can't be read. */
function pagePolicy(): string {
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="referrer" i]')
  return [...metas].at(-1)?.content.trim().toLowerCase() ?? ""
}

/** The policy the browser's own request for a picture goes by. */
function policyFor(image?: HTMLImageElement): string {
  return image?.referrerPolicy || pagePolicy()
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
 * Undefined where it is told less.
 */
export function wholeReferrerFor(url: string, image?: HTMLImageElement): string | undefined {
  if (BROWSERS_THAT_TELL_LESS.includes(import.meta.env.BROWSER)) return undefined
  const { origin, pathname, protocol, search } = window.location
  const picture = new URL(url)
  const isInTheOpen = protocol === "https:" && picture.protocol !== "https:"
  if (protocol === "file:" || picture.origin === origin || isInTheOpen) return undefined
  const whole = origin + pathname + search
  const isTold = TELLS_ALL.test(policyFor(image)) && whole.length <= MAX_REFERRER_LENGTH
  return isTold ? whole : undefined
}
