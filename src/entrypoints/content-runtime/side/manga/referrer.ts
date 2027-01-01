/** The policy the page's markup sets, if any; one a site sends as a header can't be read. */
function pagePolicy(): string {
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="referrer" i]')
  return [...metas].at(-1)?.content.trim().toLowerCase() ?? ""
}

/**
 * The Referer for a picture at `url`, "" for none. As the browser sends it with this page's own
 * request: the page's address to its own origin; but no more than its origin to another, even
 * where the page's policy lets more out, as that one's logs have no business with what is read,
 * or with a token in the address. A local page has none to send.
 */
export function refererFor(url: string, image?: HTMLImageElement): string {
  const { origin, pathname, protocol, search } = window.location
  if (protocol === "file:") return ""
  const policy = image?.referrerPolicy || pagePolicy()
  if (policy === "no-referrer" || policy === "never") return ""
  if (new URL(url).origin !== origin) return policy === "same-origin" ? "" : `${origin}/`
  const originOnly = policy === "origin" || policy === "strict-origin"
  return originOnly ? `${origin}/` : origin + pathname + search
}
