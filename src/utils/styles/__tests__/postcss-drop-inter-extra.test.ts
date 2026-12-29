import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import postcss from "postcss"
import { expect, it } from "vitest"

const require = createRequire(import.meta.url)
const dropInterExtra = require("../postcss-drop-inter-extra.cjs")

function isCovered(css: string, char: string): boolean {
  const codePoint = char.codePointAt(0)!
  return [...css.matchAll(/U\+([\dA-F]+)(?:-([\dA-F]+))?/gi)].some(
    ([, from = "", to = from]) =>
      codePoint >= Number.parseInt(from, 16) && codePoint <= Number.parseInt(to, 16),
  )
}

// Against the installed font, so an upgrade that moves these to another face fails here.
it("leaves the symbols of Chinese and Japanese text to the CJK font", () => {
  const file = require.resolve("@fontsource-variable/inter/index.css")
  const { css } = postcss([dropInterExtra()]).process(readFileSync(file, "utf8"), { from: file })

  expect("① ⑨ ※ ☆ ★ ● ○ ■ ◆ ℃ Ⅲ ⚠".split(" ").filter((char) => isCovered(css, char))).toEqual([])
  expect("A é š č ж θ ẩ €".split(" ").filter((char) => !isCovered(css, char))).toEqual([])
})
