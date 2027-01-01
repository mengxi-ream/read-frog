import type { Config } from "@/types/config/config"
import { getLanguageDirection } from "@read-frog/definitions"
import { isTextNode } from "../dom/filter"

export function setTranslationDirAndLang(element: HTMLElement, config: Config): void {
  const { targetCode } = config.language
  element.setAttribute("dir", getLanguageDirection(targetCode))
  element.setAttribute("lang", targetCode)
}

/** How the text a translation goes in, or takes the place of, runs. */
export interface DirectionAround {
  /** Whether the translation runs the other way. */
  opposed: boolean
  /** Whether it would start on the wrong side there. */
  alignStart: boolean
}

/**
 * `text-align: left` (Bootstrap 4 has it on <body>) is a page saying where its own language
 * starts, so a translation that runs the other way starts on the wrong side there. One that says
 * the far side, as a column of prices does, means that side.
 *
 * Reads styles, so it goes beside the caller's other reads: translation-modes-style-reads.test.ts
 * says what a read after each insertion costs.
 */
export function readDirectionAround(
  place: Element,
  config: Config,
  /** Whether it did before an element around `place` got the `dir` that `place` has from it now. */
  wasOpposed = false,
): DirectionAround {
  const { direction, textAlign } = window.getComputedStyle(place)
  const target = getLanguageDirection(config.language.targetCode)
  const opposed = wasOpposed || direction !== target
  return {
    opposed,
    alignStart: opposed && textAlign.endsWith(target === "rtl" ? "left" : "right"),
  }
}

/**
 * `readDirectionAround`, for a translation that takes the place of the text of `place`, and gives
 * `place` its `dir`. That moves the text only: beside a mark, it stays on the side it is on.
 */
export function readDirectionInPlace(
  place: Element,
  config: Config,
  wasOpposed?: boolean,
): DirectionAround {
  const around = readDirectionAround(place, config, wasOpposed)
  return { ...around, alignStart: around.alignStart && !isBesideMark(place) }
}

/**
 * The `display` of a wrapper whose text runs the other way than that of `parent`, where it takes
 * the place of `nodes`. Without a box (`contents`) its `dir` would say nothing about the lines its
 * text is in. In a block the lines start on their own side, but a block takes a line of its own:
 * beside an icon, a checkbox or a mark, the wrapper is inline. The items of a flex or grid row are
 * the site's layout, and stay as they are.
 *
 * Reads styles: see `readDirectionAround`.
 */
export function readOpposedWrapperDisplay(
  parent: Element,
  nodes: readonly Node[],
): "contents" | "block" | "inline" {
  const style = window.getComputedStyle(parent)
  if (/flex|grid/.test(style.display)) return "contents"
  const sharesItsLines =
    // The lines are those of the block the parent is in.
    style.display === "inline" ||
    style.display === "contents" ||
    holdsMoreThan(parent, nodes) ||
    hasMarker(style) ||
    isBesideMark(parent)
  return sharesItsLines ? "inline" : "block"
}

/** Whether `parent` holds an element, or text, that is none of `nodes`. */
function holdsMoreThan(parent: Element, nodes: readonly Node[]): boolean {
  const known = new Set(nodes)
  // Not copied into an array: a page can have thousands of lines in one element, and each of them
  // comes here.
  for (const node of parent.childNodes) {
    if (known.has(node)) continue
    if (node.nodeType === Node.ELEMENT_NODE) return true
    if (isTextNode(node) && node.data.trim() !== "") return true
  }
  return false
}

/** A list item's own marker, or the triangle of a `<summary>`. */
function hasMarker({ display, listStyleType }: CSSStyleDeclaration): boolean {
  return display === "list-item" && listStyleType !== "none"
}

/** Whether `place` is in a list item with a marker, or CSS adds something to it. */
function isBesideMark(place: Element): boolean {
  const item = place.closest("li, summary")
  return (
    // The marker of `place` itself goes where its `dir` says.
    (item !== null && item !== place && hasMarker(window.getComputedStyle(item))) ||
    ["::before", "::after"].some((pseudo) => {
      const added = window.getComputedStyle(place, pseudo)
      const isClearfix = added.display === "table" || added.clear === "both"
      return added.content !== "none" && !isClearfix
    })
  )
}
