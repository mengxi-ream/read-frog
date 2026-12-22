import type { Config } from "@/types/config/config"
import type { SiteRule } from "@/types/config/site-rules"
import { getActiveBuiltInSiteRules } from "@/utils/site-rules/active"
import { isValidSelector, urlMatchesRule } from "@/utils/site-rules/resolve"

/** What the site rules matching a page say about its manga (the rules' `manga` fields). */
export interface MangaSite {
  /** The rules it comes from, for the report when the site keeps its pictures from us. */
  ruleIds: string[]
  /** Every rule's `images`, joined: what is, or holds, a page. */
  imageSelector: string
  /** Whether the site's reader draws pages on a canvas. */
  canvas: boolean
  /** A picture whose address contains one of these is a placeholder. */
  ignoreSources: string[]
}

/**
 * The manga site `url` is on, from every enabled rule with a `manga` field that matches it, or
 * null on any other page. Built-in rules switched off on the options page are left out, and a
 * user rule can make a site a manga site too.
 */
export function resolveMangaSite(
  url: string,
  builtInRules: readonly SiteRule[],
  userRules: readonly SiteRule[],
  disabledBuiltInRuleIds: readonly string[],
): MangaSite | null {
  const disabled = new Set(disabledBuiltInRuleIds)
  const matched = [
    ...builtInRules.filter((rule) => !disabled.has(rule.id)),
    ...userRules.filter((rule) => rule.enabled !== false),
  ].filter((rule) => rule.manga && urlMatchesRule(url, rule))

  const selectors = new Set<string>()
  const ignoreSources = new Set<string>()
  let canvas = false
  for (const rule of matched) {
    for (const selector of rule.manga!.images) {
      const trimmed = selector.trim()
      if (trimmed && isValidSelector(trimmed)) selectors.add(trimmed)
    }
    for (const source of rule.manga!.ignoreSources ?? []) {
      if (source) ignoreSources.add(source)
    }
    canvas ||= rule.manga!.canvas === true
  }
  if (selectors.size === 0) return null
  return {
    ruleIds: matched.map((rule) => rule.id),
    imageSelector: [...selectors].join(","),
    canvas,
    ignoreSources: [...ignoreSources],
  }
}

export function getMangaSite(config: Config, url: string): MangaSite | null {
  return resolveMangaSite(
    url,
    getActiveBuiltInSiteRules(),
    config.siteRules?.userRules ?? [],
    config.siteRules?.disabledBuiltInRules ?? [],
  )
}
