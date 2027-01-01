import { expect, it } from "vitest"
import { getServerTranslationTarget } from "../translation-target"

it.each([
  ["zh-Hans", "zh"],
  ["en", "en"],
  ["pt-BR", "pt"],
  ["zh-Hant", undefined],
  ["yue", undefined],
] as const)("asks for %s as %s", (tag, target) => {
  expect(getServerTranslationTarget(tag as never)).toBe(target)
})
