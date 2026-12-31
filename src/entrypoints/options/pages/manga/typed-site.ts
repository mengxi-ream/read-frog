import { sitePatternForHost } from "@/utils/url-pattern"

/**
 * The pattern for a site typed or pasted into the manga list: like the popup's switch, everything
 * on it. The other lists of websites keep what was typed, a pattern; this one asks for an address,
 * and browsers leave out of the one they show the `www.` that most manga sites have. Null for what
 * is no address, such as a site's name: its row would match no page, and nothing would say so.
 */
export function typedSitePattern(typed: string): string | null {
  const text = typed.trim()
  // Nothing typed, and a pattern, which has a `*` in it, are the list's to judge.
  if (!text || text.includes("*")) return text
  const hasScheme = text.includes("://")
  const address = hasScheme ? text : `https://${text}`
  if (!URL.canParse(address)) return null
  const { protocol, hostname, port } = new URL(address)
  // So is an address of another kind.
  if (protocol !== "https:" && protocol !== "http:") return text
  const site = hostname.replace(/^www\.|\.$/g, "")
  // A host in the reader's own network may have no dot either: typed with a port or a scheme.
  const isAddress = site.includes(".") || hasScheme || port !== ""
  // Chrome takes a name's spaces too, as `%20`.
  return isAddress && !site.includes("%") ? sitePatternForHost(site) : null
}
