import { createLogger } from "@/utils/logging/logger"

const log = createLogger("url-pattern")

/**
 * The one URL matcher in the extension.
 *
 * Every list of websites the product has — auto-translate, never-auto-translate,
 * the site-control black/whitelist, the floating button and selection toolbar
 * opt-outs, iframe injection, site rules, the glossary — resolves through here.
 * There used to be a second, hostname-only matcher (`matchDomainPattern`) behind
 * the user-facing lists, which meant two visually identical pattern tables could
 * match differently. It is gone; the one difference that mattered (a bare host
 * covering its subdomains) was applied once, by a config migration, to the
 * patterns that had been stored under those semantics.
 */

/**
 * Every URL, whatever its scheme: web pages, local files, and the data:, blob:
 * and about: frames the extension runs in. Page translation injects into every
 * frame of the tab, and an `<iframe src="data:text/plain,...">` is the browser's
 * plain-text viewer just like a .txt URL, so a rule meant for every document has
 * to reach those too.
 */
export const ALL_URLS_PATTERN = "<all_urls>"

/**
 * Normalize a user/built-in rule pattern into a standard browser match pattern.
 *
 * Accepted shorthands (bare host expands to scheme "*" and path "/*"):
 * - "github.com"            exact host, any path
 * - "*.example.com"         apex + subdomains
 * - "www.amazon.*"          any TLD
 * - "github.com/settings"   path kept verbatim
 * - "https://example.com"   scheme kept; missing path expands to "/*"
 * - "[::1]"                 IPv6 literal, exact host
 * - "<all_urls>"            kept as is: every URL, whatever its scheme
 *
 * Returns `null` for patterns we cannot support (non-http(s) schemes, ports,
 * empty input). Callers drop null patterns with a warning instead of failing
 * hard.
 */
export function normalizeUrlPattern(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) {
    return null
  }
  // The shorthand expansion below would read it as a host name.
  if (trimmed === ALL_URLS_PATTERN) {
    return ALL_URLS_PATTERN
  }

  let scheme = "*"
  let rest = trimmed
  const schemeMatch = trimmed.match(/^([a-z][a-z0-9+.-]*|\*):\/\//i)
  if (schemeMatch) {
    scheme = schemeMatch[1]!.toLowerCase()
    rest = trimmed.slice(schemeMatch[0].length)
  }
  if (scheme !== "*" && scheme !== "http" && scheme !== "https") {
    return null
  }

  const slashIndex = rest.indexOf("/")
  const host = (slashIndex === -1 ? rest : rest.slice(0, slashIndex)).toLowerCase()
  const path = slashIndex === -1 ? "/*" : rest.slice(slashIndex)

  // Reject hosts with ports (a pattern matches whatever the port) or empty
  // hosts. An IPv6 literal is the one host shape whose colons are part of the
  // address rather than a port, and `URL.hostname` keeps its brackets, so it
  // compares as an ordinary exact host.
  if (!host || (host.includes(":") && !isBracketedIpv6(host))) {
    return null
  }

  return `${scheme}://${host}${path}`
}

function isBracketedIpv6(host: string): boolean {
  return host.startsWith("[") && host.endsWith("]")
}

/**
 * The regex of a normalized pattern, for the text `getMatchedText` gives.
 *
 * A `*` is any run of characters of the host, or of the path, so built-in rules
 * can write "www.amazon.*" and "javdb*.com". A leading "*." also stands for no
 * subdomain at all, so "*.example.com" covers the apex.
 */
function compilePattern(normalized: string): RegExp {
  if (normalized === ALL_URLS_PATTERN) return /^/

  const [, scheme, subdomains, host, path] = /^(.+?):\/\/(\*\.)?([^/]+)(.+)$/s.exec(normalized)!
  return new RegExp(
    [
      `^${scheme === "*" ? "https?" : scheme}://`,
      subdomains ? "(?:[^/]*\\.)?" : "",
      wildcardSource(host!, "[^/]*"),
      wildcardSource(path!, ".*"),
      "$",
    ].join(""),
  )
}

function wildcardSource(text: string, wildcard: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("\\*", wildcard)
}

// The background checks every iframe that loads in any page against the patterns
// of the built-in site rules, over a thousand, so their regexes are built once.
const patternCache = new Map<string, RegExp | null>()

function getCompiledPattern(rawPattern: string): RegExp | null {
  let compiled = patternCache.get(rawPattern)
  if (compiled === undefined) {
    const normalized = normalizeUrlPattern(rawPattern)
    compiled = normalized === null ? null : compilePattern(normalized)
    if (compiled === null) {
      log.warn("Unsupported URL pattern dropped", { pattern: rawPattern })
    }
    patternCache.set(rawPattern, compiled)
  }
  return compiled
}

// Those checks are all of one URL, so it is parsed once too.
let lastMatched: { url: string; text: string | null } | undefined

/**
 * What of `url` a pattern sees: its scheme, host and path, without the port,
 * the query string and the hash. Null when `url` is not a URL.
 */
function getMatchedText(url: string): string | null {
  if (!lastMatched || lastMatched.url !== url) {
    let text: string | null = null
    try {
      const { protocol, hostname, pathname } = new URL(url)
      text = `${protocol}//${hostname}${pathname}`
    } catch {}
    lastMatched = { url, text }
  }
  return lastMatched.text
}

export function urlMatchesPattern(url: string, rawPattern: string): boolean {
  const text = getMatchedText(url)
  return text !== null && getCompiledPattern(rawPattern)?.test(text) === true
}

/**
 * The pattern to store when the EXTENSION picked a site on the user's behalf.
 *
 * The popup's per-site toggles ("always translate this site", "never translate
 * this site") hand us a hostname, not a pattern: the user pointed at the page
 * they were on, and what they mean by "this site" includes `www.` and whatever
 * else lives under it. So a bare host becomes `*.host`, whose leading `*.`
 * matches zero or more labels and therefore covers the apex too.
 *
 * This is NOT applied to a pattern someone typed. `example.com` is valid
 * match-pattern syntax with a meaning of its own — that exact host — and
 * silently widening it would be rewriting their input. The website tables store
 * what was typed; see `usePatternList`. The list of manga sites is the exception:
 * it asks for an address, not for a pattern; see `typedSitePattern`.
 *
 * The config migration carries a frozen copy of this transform, for the stored
 * patterns of the hostname-only matcher this module replaced.
 *
 * Anything already carrying a path, a wildcard or a colon is returned as-is. The
 * colon case is reachable: an IPv6 literal host is `[::1]`, and `*.[::1]` would
 * be nonsense.
 */
export function sitePatternForHost(hostname: string): string {
  const trimmed = hostname.trim()
  if (trimmed === "" || trimmed.includes("/") || trimmed.includes("*") || trimmed.includes(":")) {
    return trimmed
  }
  // Lowercased because a host is case-insensitive and this value is compared as
  // a string when deciding whether the site is already in the list.
  return `*.${trimmed.toLowerCase()}`
}

export type UserSitePatternError = "empty" | "gluedWildcard" | "unsupported"

/**
 * Whether a pattern typed into one of the website lists can be accepted.
 *
 * `gluedWildcard` is the sharp edge worth blocking: a `*` sharing a label with
 * other characters compiles to `[^/]*`, which does not stop at a label
 * boundary — `*example.com` matches `notexample.com`. Only a whole-label
 * wildcard (`*.example.com`, `example.*`, `*`) is allowed here.
 *
 * The site-rules JSON editor deliberately does NOT apply this: the built-in
 * rules use glued wildcards on purpose (`javdb*.com`, `affiliate.tiktok*.com`),
 * and its author is expected to know what they are writing.
 */
export function getUserSitePatternError(input: string): UserSitePatternError | null {
  const trimmed = input.trim()
  if (trimmed === "") {
    return "empty"
  }

  const afterScheme = trimmed.includes("://") ? trimmed.slice(trimmed.indexOf("://") + 3) : trimmed
  const host = afterScheme.split("/", 1)[0]!
  if (
    !isBracketedIpv6(host) &&
    host.split(".").some((label) => label !== "*" && label.includes("*"))
  ) {
    return "gluedWildcard"
  }

  return normalizeUrlPattern(trimmed) === null ? "unsupported" : null
}
