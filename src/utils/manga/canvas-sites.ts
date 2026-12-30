// The canvas sites from the bundled site rules, where the background puts the canvas recorder
// (background/manga/canvas-recorder.ts).
import rules from "@/utils/site-rules/built-in/rules.json"

interface RuleLike {
  id: string
  matches: string | string[]
  manga?: { canvas?: boolean }
}

/**
 * Manifest match patterns allow a host wildcard only as a leading "*.", so the few canvas sites
 * listed with any domain ending get theirs spelled out here.
 */
const SPELLED_OUT_HOSTS: Record<string, string[]> = {
  "seiga.nicovideo.*": ["seiga.nicovideo.jp"],
  "sp.*.nicovideo.*": ["sp.manga.nicovideo.jp", "sp.seiga.nicovideo.jp"],
}

/**
 * The manifest match patterns that cover every page of the sites whose reader draws manga on a
 * canvas. A rule's path is dropped: a reader that a site opens without loading a new page needs
 * the recorder from the site's first page on. Throws for a host it cannot spell, which a test
 * catches, rather than leave a site without the recorder.
 */
export function mangaCanvasMatchPatterns(siteRules: readonly RuleLike[]): string[] {
  const patterns = new Set<string>()
  for (const rule of siteRules) {
    if (rule.manga?.canvas !== true) continue
    for (const raw of Array.isArray(rule.matches) ? rule.matches : [rule.matches]) {
      const schemeMatch = raw.trim().match(/^(https?|\*):\/\//i)
      const scheme = schemeMatch ? schemeMatch[1]!.toLowerCase() : "*"
      const rest = schemeMatch ? raw.trim().slice(schemeMatch[0].length) : raw.trim()
      const host = rest.split("/", 1)[0]!.toLowerCase()
      const wildcards = host.split("*").length - 1
      const hosts =
        wildcards === 0 || (wildcards === 1 && host.startsWith("*."))
          ? [host]
          : SPELLED_OUT_HOSTS[host]
      if (!hosts) {
        throw new Error(`Manga canvas site "${rule.id}": no match pattern for "${raw}"`)
      }
      for (const name of hosts) patterns.add(`${scheme}://${name}/*`)
    }
  }
  return [...patterns].sort()
}

export const MANGA_CANVAS_MATCHES: string[] = mangaCanvasMatchPatterns(rules)
