// @vitest-environment jsdom

import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { CONTENT_WRAPPER_CLASS, TRANSLATION_ONLY_ATTRIBUTE } from "@/utils/constants/dom-labels"

// Read from disk: an imported stylesheet is empty in tests.
const readCss = (file: string) => readFileSync(path.resolve(__dirname, "..", file), "utf8")
const subtitleLinesCss = readCss("subtitle-lines.css")
const translationNodePresetCss = readCss("translation-node-preset.css")

function style(selector: string, property: string) {
  const element = document.querySelector(selector)
  if (!element) throw new Error(`no ${selector}`)
  return getComputedStyle(element).getPropertyValue(property)
}

function render(css: string, html: string) {
  document.head.innerHTML = `<style>${css}</style>`
  document.body.innerHTML = html
}

describe("Korean line breaks", () => {
  const wrapper = (lang: string) =>
    `<span class="${CONTENT_WRAPPER_CLASS}" lang="${lang}"><span id="text">번역 <a id="link">링크</a></span></span>`

  it("keeps the words of a Korean translation whole, in its links too, on a page that breaks anywhere", () => {
    render(`body * { word-break: break-all }${translationNodePresetCss}`, wrapper("ko"))

    expect(style("#text", "word-break")).toBe("keep-all")
    expect(style("#link", "word-break")).toBe("keep-all")
    // A long URL must still wrap.
    expect(style("#text", "overflow-wrap")).toBe("anywhere")
  })

  it.each(["zh-Hans", "zh-Hant", "yue", "ja"])(
    "lets a translation into %s break between characters",
    (lang) => {
      render(translationNodePresetCss, wrapper(lang))

      expect(style("#text", "word-break")).toBe("normal")
    },
  )

  it("applies in translation-only mode, but not to a Korean page's own text", () => {
    render(
      translationNodePresetCss,
      `<p id="translated" ${TRANSLATION_ONLY_ATTRIBUTE} lang="ko">번역</p><p id="own" lang="ko">원문</p>`,
    )

    expect(style("#translated", "word-break")).toBe("keep-all")
    expect(style("#translated", "overflow-wrap")).toBe("break-word")
    expect(style("#own", "word-break")).not.toBe("keep-all")
  })

  it("applies to Korean subtitles, unless custom CSS says otherwise", () => {
    const line = `<div class="subtitles-translation" id="line" lang="ko">자막</div>`
    render(subtitleLinesCss, line)
    expect(style("#line", "word-break")).toBe("keep-all")

    render(`${subtitleLinesCss}.subtitles-translation { word-break: break-all }`, line)
    expect(style("#line", "word-break")).toBe("break-all")

    render(subtitleLinesCss, line.replace('lang="ko"', 'lang="ja"'))
    expect(style("#line", "word-break")).not.toBe("keep-all")
  })
})
