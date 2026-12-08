import type { SiteRule } from "@/types/config/site-rules"
import { dequal } from "dequal"

/**
 * `edited`, each key the user left as `before` has it taking what the rule has
 * `now`. A rule the user added has no key before.
 */
function mergeRule(before: Partial<SiteRule>, edited: SiteRule, now: SiteRule): SiteRule {
  const merged: Record<string, unknown> = {}
  const keys = new Set([...Object.keys(edited), ...Object.keys(now)]) as Set<keyof SiteRule>
  for (const key of keys) {
    const value = dequal(edited[key], before[key]) ? now[key] : edited[key]
    if (value !== undefined) merged[key] = value
  }
  return merged as SiteRule
}

/**
 * The rules a save of the editor writes: what the user made of `base`, the
 * rules the text was edited from, put onto `current`, the rules as they are
 * now. The three differ when the rules changed under unsaved edits, as when
 * another device's change lands. Written as it is, `edited` would take that
 * change back, and cloud sync would send that to every device as a change
 * made now.
 *
 * So only what the user changed comes from `edited`, by rule and by key, the
 * unit cloud sync merges by (`SITE_RULE_FIELDS`). A rule that came meanwhile
 * stays: at the end, where one from another device goes, or, where the user
 * added a rule of its id, under that rule's keys, as the cloud merges two
 * records made under one id. A rule deleted meanwhile stays deleted, unless
 * the user changed it. A rule the user deleted is deleted, unless it changed
 * meanwhile: that is a version they have not seen, and the cloud refuses such
 * a delete too.
 */
export function mergeUserRules(
  base: readonly SiteRule[],
  edited: readonly SiteRule[],
  current: readonly SiteRule[],
): SiteRule[] {
  const baseById = new Map(base.map((rule) => [rule.id, rule]))
  const currentById = new Map(current.map((rule) => [rule.id, rule]))
  const editedIds = new Set(edited.map((rule) => rule.id))

  const merged: SiteRule[] = []
  for (const rule of edited) {
    const before = baseById.get(rule.id)
    const now = currentById.get(rule.id)
    if (now) merged.push(mergeRule(before ?? {}, rule, now))
    else if (!dequal(rule, before)) merged.push(rule)
  }
  for (const rule of current) {
    if (!editedIds.has(rule.id) && !dequal(rule, baseById.get(rule.id))) merged.push(rule)
  }
  return merged
}
