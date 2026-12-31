import { sitePatternForHost } from "@/utils/url-pattern"

/**
 * The pattern for a site typed or pasted into the manga list: like the popup's switch, everything
 * on it. The other lists of websites keep what was typed, a pattern; this one asks for an address,
 * and browsers leave out of the one they show the `www.` that most manga sites have.
 */
export function typedSitePattern(typed: string): string {
  const text = typed.trim()
  const address = text.includes("://") ? text : `https://${text}`
  // One with a `*` is a pattern already, and what is no address is the list's to turn down.
  if (text.includes("*") || !URL.canParse(address)) return text
  const { protocol, hostname } = new URL(address)
  if (protocol !== "https:" && protocol !== "http:") return text
  return sitePatternForHost(hostname.replace(/^www\./, ""))
}
