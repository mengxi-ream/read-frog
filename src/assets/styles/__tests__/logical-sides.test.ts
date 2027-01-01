// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

const readCss = (file: string) => readFileSync(path.resolve(__dirname, "..", file), "utf8")

// Translations run either way, so their styles say start and end: with `left`, a quote's bar
// stays on the left of Arabic, which starts on the right.
describe("the styles of a page's translations", () => {
  it.each(["custom-translation-node.css", "translation-node-preset.css"])(
    "name no physical side: %s",
    (file) => {
      const rules = readCss(file).replace(/\/\*.*?\*\//gs, "")

      expect(rules.match(/[\w-]*\b(?:left|right)\b[^;{}]*/g)).toBeNull()
    },
  )
})

describe("the styles of our interface", () => {
  it("let text in a list item start on its own side, whatever side the list is on", () => {
    const [ours] = readCss("theme.css").match(/^ *li \{.*?\}/ms) ?? []
    // What `match-parent` comes to in an Arabic list, in Firefox and Safari.
    document.head.innerHTML = `<style>li { text-align: right; } ${ours}</style>`
    document.body.innerHTML = `<ol dir="rtl" style="text-align: start"><li><pre dir="ltr"></pre></li></ol>`

    expect(getComputedStyle(document.querySelector("pre")!).textAlign).toBe("start")
  })
})
