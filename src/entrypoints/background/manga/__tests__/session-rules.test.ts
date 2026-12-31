import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { browser } from "#imports"

const updateSessionRules =
  vi.fn<(update: { removeRuleIds?: number[]; addRules?: { id: number }[] }) => Promise<void>>()
const getSessionRules = vi.fn<() => Promise<{ id: number }[]>>()

const RULE = { action: { type: "modifyHeaders" }, condition: {} } as const

/** The background, started anew. */
async function start() {
  vi.resetModules()
  return await import("../session-rules")
}

beforeEach(() => {
  updateSessionRules.mockReset().mockResolvedValue()
  getSessionRules.mockReset().mockResolvedValue([])
  Object.defineProperty(browser, "declarativeNetRequest", {
    configurable: true,
    value: { updateSessionRules, getSessionRules },
  })
})

afterEach(() => {
  Reflect.deleteProperty(browser, "declarativeNetRequest")
})

it("takes back the rules a stopped background left, and no other", async () => {
  getSessionRules.mockResolvedValue([{ id: 12 }, { id: 7_340_003 }, { id: 7_341_000 }])
  const { dropLeftoverRules } = await start()
  await dropLeftoverRules()
  expect(updateSessionRules.mock.calls).toEqual([[{ removeRuleIds: [7_340_003] }]])
})

// Chrome drops the pages it keeps for Back on every change.
it("changes nothing where none was left", async () => {
  const { dropLeftoverRules } = await start()
  await dropLeftoverRules()
  expect(updateSessionRules).not.toHaveBeenCalled()
})

it("sets no rule before those left are gone", async () => {
  let answer: (rules: { id: number }[]) => void = () => {}
  getSessionRules.mockReturnValue(new Promise((resolve) => (answer = resolve)))
  const { addSessionRule, dropLeftoverRules } = await start()
  void dropLeftoverRules()
  const added = addSessionRule(RULE)
  answer([{ id: 7_340_000 }])
  const takeBack = await added
  const [[first], [second]] = updateSessionRules.mock.calls as [
    Parameters<typeof updateSessionRules>,
    Parameters<typeof updateSessionRules>,
  ]
  expect(first).toEqual({ removeRuleIds: [7_340_000] })
  const { id } = second.addRules![0]!
  await takeBack()
  expect(updateSessionRules).toHaveBeenLastCalledWith({ removeRuleIds: [id] })
})

it("still sets one where those left can't be looked up", async () => {
  getSessionRules.mockRejectedValue(new Error("No"))
  const { addSessionRule } = await start()
  await addSessionRule(RULE)
  expect(updateSessionRules).toHaveBeenCalledTimes(1)
})
