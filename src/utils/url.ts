export function getPageTranslationOriginScope(url: string): string | null {
  try {
    const urlObj = new URL(url)

    if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") return null

    return urlObj.origin
  } catch {
    return null
  }
}

/**
 * Whether two URLs show the same page: a hash or query change keeps it. The
 * content runtime treats a URL change as a new page only when this is false.
 */
export function isSamePageUrl(from: string, to: string): boolean {
  try {
    const fromUrl = new URL(from)
    const toUrl = new URL(to)

    return fromUrl.origin === toUrl.origin && fromUrl.pathname === toUrl.pathname
  } catch {
    return false
  }
}

export function areSamePageTranslationOrigin(from: string, to: string): boolean {
  const fromScope = getPageTranslationOriginScope(from)
  const toScope = getPageTranslationOriginScope(to)

  return fromScope !== null && fromScope === toScope
}

/**
 * Hostname of an http(s) URL for analytics — no path, query, or fragment, so the
 * event says which site was used without revealing which page.
 */
export function getAnalyticsSiteDomain(url: string | undefined): string | undefined {
  if (!url) return undefined

  try {
    const urlObj = new URL(url)
    if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") return undefined
    return urlObj.hostname || undefined
  } catch {
    return undefined
  }
}
