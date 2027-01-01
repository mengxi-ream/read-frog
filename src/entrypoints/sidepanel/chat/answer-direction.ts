import type { LanguageTag } from "@read-frog/definitions"
import type { ExtraProps } from "streamdown/core"
import { getLanguageDirection } from "@read-frog/definitions"

type HastElement = NonNullable<ExtraProps["node"]>
type HastParent = Pick<HastElement, "children">
export type Direction = ReturnType<typeof getLanguageDirection>

/** Runs from left to right in any language, and says nothing of the language around it. */
const CODE = new Set(["pre", "code"])

/** The ranges Unicode keeps for scripts written from right to left. */
const RTL_LETTER =
  /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u

const WORDS = new Intl.Segmenter(undefined, { granularity: "word" })

/** A web or mail address, or a path. */
const ADDRESS = /\w@|[\w:]\//

/**
 * Which way the user reads: as the language they translate into, or from right to left if that is
 * how their question starts.
 */
export function readerDirection(targetCode: LanguageTag, question: string): Direction {
  const letter = /\p{L}/u.exec(question)?.[0] ?? ""
  return RTL_LETTER.test(letter) ? "rtl" : getLanguageDirection(targetCode)
}

/** What a block says, but for the code in it. */
function textOf(block: HastParent): string {
  return block.children
    .map((child) => {
      if (child.type === "text") return child.value
      return child.type === "element" && !CODE.has(child.tagName) ? textOf(child) : ""
    })
    .join(" ")
}

/** The rows of a table and the items of a list, as each of them is like the next; else the block. */
function partsOf(block: HastElement): HastElement[] {
  const elementsIn = (parent: HastParent) =>
    parent.children.filter((child) => child.type === "element")
  if (block.tagName === "table") return elementsIn(block).flatMap(elementsIn)
  return block.tagName === "ul" || block.tagName === "ol" ? elementsIn(block) : [block]
}

/** How many words of a text run each way, for someone who reads `reader`. */
function countWords(text: string, reader: Direction): Record<Direction, number> {
  // An address says as little of the language around it as code does, and is many words.
  const said = text.replace(/[!-~]+/g, (run) => (ADDRESS.test(run) ? " " : run))
  const count = { ltr: 0, rtl: 0 }
  for (const { segment } of WORDS.segment(said)) {
    const letter = /\p{L}/u.exec(segment)?.[0]
    if (!letter) continue
    if (RTL_LETTER.test(letter)) count.rtl += 1
    // To someone who reads Arabic, a word with a capital is a name, and the text around it no less
    // Arabic. To others it can be what they read: "Good morning".
    else if (reader === "ltr" || !/\p{Lu}/u.test(letter)) count.ltr += 1
  }
  return count
}

/**
 * Which way a block runs: as the user reads, unless twice as many of its words run the other way.
 * Chat often puts two languages side by side, and then the one with more words changes all the
 * time. The first row or item with a word that runs as the user reads decides for all of them, so
 * that they stay where they are while the next ones are written.
 */
function directionOf(block: HastElement, reader: Direction): Direction {
  if (!RTL_LETTER.test(textOf(block))) return "ltr"
  const other = reader === "rtl" ? "ltr" : "rtl"
  for (const part of partsOf(block)) {
    const count = countWords(textOf(part), reader)
    if (count[reader] > 0) return count[other] >= 2 * count[reader] ? other : reader
  }
  return other
}

/** What in a block from right to left has to say its direction too. */
function directInside(block: HastParent): void {
  for (const child of block.children) {
    if (child.type !== "element") continue
    if (CODE.has(child.tagName)) {
      child.properties.dir = "ltr"
      continue
    }
    // Its scroll button goes by it.
    if (child.tagName === "table") child.properties.dir = "rtl"
    directInside(child)
  }
}

/**
 * Gives each block of an answer the direction of its text. Streamdown's own `dir="auto"` goes by
 * the first letter while a block is written, and by most of its letters once the next one starts:
 * a paragraph that opens with an English word would change sides then. And it gives nothing to
 * what is inside a block.
 */
export function rehypeDirection(reader: Direction) {
  return (tree: HastParent) => {
    for (const block of tree.children) {
      if (block.type !== "element") continue
      block.properties.dir = CODE.has(block.tagName) ? "ltr" : directionOf(block, reader)
      if (block.properties.dir === "rtl") directInside(block)
    }
  }
}
