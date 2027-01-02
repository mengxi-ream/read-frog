import type { Config } from "@/types/config/config"
import { getLanguageDirection } from "@read-frog/definitions"
import { isHTMLElement, isTextNode } from "../dom/filter"
import { getOwnerDocument } from "../dom/node"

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
 * the far side, as a column of prices does, means that side. So does `end`, which would turn to
 * the other side with the text.
 *
 * Reads styles, so it goes beside the caller's other reads: translation-modes-style-reads.test.ts
 * says what a read after each insertion costs.
 */
export function readDirectionAround(
  place: Element,
  config: Config,
  /** Whether it did before `place`, or an element around it, got the `dir` it has now. */
  wasOpposed = false,
): DirectionAround {
  const { direction, textAlign } = window.getComputedStyle(place)
  const target = getLanguageDirection(config.language.targetCode)
  const opposed = wasOpposed || direction !== target
  const ownSide = target === "rtl" ? "left" : "right"
  return {
    opposed,
    alignStart: opposed && (textAlign === "end" || textAlign.endsWith(ownSide)),
  }
}

/**
 * `readDirectionAround`, for a translation that takes the place of `nodes` in `place`. `place` gets
 * its `dir`, or, where the text can't be swapped into the site's own nodes, a wrapper in `place`
 * does. Only text too long for one line leaves the side the page says, as it does in a translation
 * under its paragraph: a short one would leave behind the icon or the bullet beside it, whatever
 * draws that. Where `place` gets the `dir`, a list item's own marker goes where that says, and its
 * text with it. With a wrapper the marker stays: see `readOpposedWrapperDisplay`.
 */
export function readDirectionInPlace(
  place: Element,
  nodes: readonly Node[],
  config: Config,
  wasOpposed?: boolean,
): DirectionAround {
  const around = readDirectionAround(place, config, wasOpposed)
  if (!around.alignStart) return around
  const style = window.getComputedStyle(place)
  return { ...around, alignStart: style.textAlign === "end" || hasMarker(style) || wraps(nodes) }
}

/**
 * The `display` of a wrapper whose text runs the other way than that of `parent`, where it takes
 * the place of `nodes`. Without a box (`contents`) its `dir` would say nothing about the lines its
 * text is in. In a block the lines start on their own side, but a block takes a line of its own:
 * where something else is on its lines, the wrapper is inline. So it is for a text of one line,
 * which stays where it is: see `readDirectionInPlace`. The items of a flex or grid row are the
 * site's layout, and stay as they are.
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
    hasMarker(style) ||
    holdsMoreThan(parent, nodes)
  return !sharesItsLines && wraps(nodes) ? "block" : "inline"
}

/** A list item's own marker, or the triangle of a `<summary>`. */
function hasMarker({ display, listStyleType, listStyleImage }: CSSStyleDeclaration): boolean {
  return display === "list-item" && (listStyleType !== "none" || listStyleImage !== "none")
}

/** Whether `parent` holds an element, or text, that is none of `nodes`, or CSS adds something. */
function holdsMoreThan(parent: Element, nodes: readonly Node[]): boolean {
  const known = new Set(nodes)
  // Not copied into an array: a page can have thousands of lines in one element, and each of them
  // comes here.
  for (const node of parent.childNodes) {
    if (known.has(node)) continue
    if (node.nodeType === Node.ELEMENT_NODE) return true
    if (isTextNode(node) && node.data.trim() !== "") return true
  }
  return ["::before", "::after"].some((pseudo) => {
    const added = window.getComputedStyle(parent, pseudo)
    const isClearfix = added.display === "table" || added.clear === "both"
    return added.content !== "none" && !isClearfix
  })
}

/**
 * Whether the text of `nodes` is too long for one line. Its boxes are as high as its font, not as
 * its lines: where those are set close together, as in headlines, a box begins above the end of the
 * one before it. So the next line is where the middle of a box is below the first one.
 */
function wraps(nodes: readonly Node[]): boolean {
  const range = getOwnerDocument(nodes[0]!).createRange()
  let first: DOMRect | undefined
  const goesOn = (node: Node): boolean => {
    if (isTextNode(node)) {
      range.selectNodeContents(node)
      return [...range.getClientRects()].some(
        (box) => (box.top + box.bottom) / 2 >= (first ??= box).bottom,
      )
    }
    // What only a screen reader gets is in a box of one pixel, a word on each line.
    return isHTMLElement(node) && node.offsetWidth !== 1 && [...node.childNodes].some(goesOn)
  }
  return nodes.some(goesOn)
}
