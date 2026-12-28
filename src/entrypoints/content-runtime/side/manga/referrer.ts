/** The policy the page's markup sets, if any; one a site sends as a header can't be read. */
function pagePolicy(): string {
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="referrer" i]')
  return [...metas].at(-1)?.content.trim().toLowerCase() ?? ""
}

/**
 * The Referer the browser sends with this page's own request for a picture at `url`, "" for
 * none: the page's address to its own origin, and no more than its origin to another, whose
 * logs have no business with what is read, or with a token in the address.
 */
export function refererFor(url: string, image?: HTMLImageElement): string {
  const { origin, pathname, search } = window.location
  const policy = image?.referrerPolicy || pagePolicy()
  if (policy === "no-referrer" || policy === "never") return ""
  if (new URL(url).origin !== origin) return policy === "same-origin" ? "" : `${origin}/`
  const originOnly = policy === "origin" || policy === "strict-origin"
  return originOnly ? `${origin}/` : origin + pathname + search
}
