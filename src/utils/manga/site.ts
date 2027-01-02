import type { Config } from "@/types/config/config"
import type { SiteRule } from "@/types/config/site-rules"
import { isFeatureOn } from "@/utils/features"
import { getActiveBuiltInSiteRules } from "@/utils/site-rules/active"
import { isValidSelector, urlMatchesRule } from "@/utils/site-rules/resolve"
import { urlMatchesPattern } from "@/utils/url-pattern"

/** What the site rules matching a page say about its manga (the rules' `manga` fields). */
export interface MangaSite {
  /**
   * The built-in rules it comes from, for the report when the site keeps its pictures from us. The
   * user's own are left out: people type those ids.
   */
  ruleIds: string[]
  /** Every rule's `images`, joined: what is, or holds, a page. */
  imageSelector: string
  /** Whether the site's reader draws pages on a canvas. */
  canvas: boolean
  /** Whether what `imageSelector` finds holds one page in strips, where it isn't a picture. */
  strips: boolean
  /**
   * Where pages are read as they lie, and not in the document's order: finds something on the page
   * while those side by side are read from right to left.
   */
  rightToLeft: string | null
  /** Finds what around a page its translation goes in, where it can't go beside the picture. */
  holder: string | null
  /** Finds what the site hides the pages with that are beside those it shows. */
  curtain: string | null
  /** Finds the link to the next page, where the site is to be asked for the pages ahead. */
  nextPage: string | null
  /** Whether the order in which the site asks for its pictures is that of the pages. */
  loadsInOrder: boolean
  /** A picture whose address contains one of these is a placeholder. */
  ignoreSources: string[]
}

/** A site's front page, where its rules find nothing but covers and banners. */
export function isFrontPage(url: string): boolean {
  const { pathname, search, hash } = new URL(url)
  return pathname === "/" && !search && !hash
}

/**
 * The manga site `url` is on, from every enabled rule with a `manga` field that matches it, or
 * null on any other page. Built-in rules the config has switched off are left out (the options
 * page doesn't list those for manga), and a user rule can make a site a manga site too.
 */
export function resolveMangaSite(
  url: string,
  builtInRules: readonly SiteRule[],
  userRules: readonly SiteRule[],
  disabledBuiltInRuleIds: readonly string[],
): MangaSite | null {
  const disabled = new Set(disabledBuiltInRuleIds)
  const matched = [
    ...(isFrontPage(url) ? [] : builtInRules.filter((rule) => !disabled.has(rule.id))),
    ...userRules.filter((rule) => rule.enabled !== false),
  ].filter((rule) => rule.manga && urlMatchesRule(url, rule))

  const selectors = new Set<string>()
  const rightToLeft = new Set<string>()
  const holder = new Set<string>()
  const curtain = new Set<string>()
  const nextPage = new Set<string>()
  const ignoreSources = new Set<string>()
  let canvas = false
  let strips = false
  let loadsInOrder = false
  const add = (selector: string, to: Set<string>) => {
    const trimmed = selector.trim()
    if (trimmed && isValidSelector(trimmed)) to.add(trimmed)
  }
  for (const rule of matched) {
    for (const selector of rule.manga!.images) add(selector, selectors)
    add(rule.manga!.rightToLeft ?? "", rightToLeft)
    add(rule.manga!.holder ?? "", holder)
    add(rule.manga!.curtain ?? "", curtain)
    add(rule.manga!.nextPage ?? "", nextPage)
    for (const source of rule.manga!.ignoreSources ?? []) {
      if (source) ignoreSources.add(source)
    }
    canvas ||= rule.manga!.canvas === true
    strips ||= rule.manga!.strips === true
    loadsInOrder ||= rule.manga!.loadsInOrder === true
  }
  if (selectors.size === 0) return null
  return {
    ruleIds: matched.filter((rule) => builtInRules.includes(rule)).map((rule) => rule.id),
    imageSelector: [...selectors].join(","),
    canvas,
    strips,
    rightToLeft: [...rightToLeft].join(",") || null,
    holder: [...holder].join(",") || null,
    curtain: [...curtain].join(",") || null,
    nextPage: [...nextPage].join(",") || null,
    loadsInOrder,
    ignoreSources: [...ignoreSources],
  }
}

/** The manga site `url` is on; null on any other page, and with manga translation switched off. */
export function getMangaSite(config: Config, url: string): MangaSite | null {
  if (!isFeatureOn(config, "manga")) return null
  return resolveMangaSite(
    url,
    getActiveBuiltInSiteRules(),
    config.siteRules?.userRules ?? [],
    config.siteRules?.disabledBuiltInRules ?? [],
  )
}

/** The patterns of the reader's list that have `url`; none where it isn't on the list. */
export function getAutoTranslatePatterns(config: Config, url: string): string[] {
  return config.manga.autoTranslatePatterns.filter((pattern) => urlMatchesPattern(url, pattern))
}
