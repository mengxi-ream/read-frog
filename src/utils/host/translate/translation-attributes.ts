import type { Config } from "@/types/config/config"
import { getLanguageDirection } from "@read-frog/definitions"

export function setTranslationDirAndLang(element: HTMLElement, config: Config): void {
  const { targetCode } = config.language
  element.setAttribute("dir", getLanguageDirection(targetCode))
  element.setAttribute("lang", targetCode)
}

/**
 * Whether the translation runs the other way than `place`, the element it goes in, and, if so,
 * whether it starts on the wrong side there. `text-align: left` (Bootstrap 4 has it on <body>) is
 * a page saying where its own language starts. One that says the far side, as a column of prices
 * does, means that side.
 *
 * Reads styles, so it goes beside the caller's other reads: translation-modes-style-reads.test.ts
 * says what a read after each insertion costs.
 */
export function readDirectionAround(
  place: Element,
  config: Config,
): { opposed: boolean; alignStart: boolean } {
  const { direction, textAlign } = window.getComputedStyle(place)
  const opposed = direction !== getLanguageDirection(config.language.targetCode)
  return {
    opposed,
    alignStart: opposed && textAlign.endsWith(direction === "rtl" ? "right" : "left"),
  }
}
