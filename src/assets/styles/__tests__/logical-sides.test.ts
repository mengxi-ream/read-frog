import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

// Translations run either way, so their styles say start and end: with `left`, a quote's bar
// stays on the left of Arabic, which starts on the right.
describe("the styles of a page's translations", () => {
  it.each(["custom-translation-node.css", "translation-node-preset.css"])(
    "name no physical side: %s",
    (file) => {
      const css = readFileSync(path.resolve(__dirname, "..", file), "utf8")
      const rules = css.replace(/\/\*.*?\*\//gs, "")

      expect(rules.match(/[\w-]*\b(?:left|right)\b[^;{}]*/g)).toBeNull()
    },
  )
})
