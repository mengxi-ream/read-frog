import type { Browser } from "#imports"
import { browser } from "#imports"

/** Ours are numbered from here, out of the way of any other rule. */
const RULE_ID_BASE = 7_340_000
const RULE_ID_SPAN = 1000
let nextRule = 0

type Rule = Pick<Browser.declarativeNetRequest.Rule, "action" | "condition">

/** Safari's build has no permission for rules (wxt.config.ts). */
export function canSetRules(): boolean {
  return typeof browser.declarativeNetRequest?.updateSessionRules === "function"
}

let leftoversGone: Promise<void> | null = null

/**
 * Takes back the rules of a background that was stopped before it could: they would stand until
 * the browser is closed. Asked first, as any change of rules empties what Chrome keeps for Back.
 */
export function dropLeftoverRules(): Promise<void> {
  leftoversGone ??= (async () => {
    if (!canSetRules()) return
    const ids = (await browser.declarativeNetRequest.getSessionRules())
      .map(({ id }) => id)
      .filter((id) => id >= RULE_ID_BASE && id < RULE_ID_BASE + RULE_ID_SPAN)
    if (ids.length > 0) {
      await browser.declarativeNetRequest.updateSessionRules({ removeRuleIds: ids })
    }
  })().catch(() => {})
  return leftoversGone
}

/** Sets a rule for this browser session; what it returns takes it back. */
export async function addSessionRule(rule: Rule): Promise<() => Promise<void>> {
  // Or this one could go with them, under a number of theirs.
  await dropLeftoverRules()
  const id = RULE_ID_BASE + (nextRule++ % RULE_ID_SPAN)
  await browser.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [id],
    addRules: [{ id, priority: 1, ...rule }],
  })
  return async () => {
    await browser.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] }).catch(() => {})
  }
}
