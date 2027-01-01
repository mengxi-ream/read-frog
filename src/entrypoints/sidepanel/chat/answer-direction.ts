import type { ExtraProps } from "streamdown/core"

type HastElement = NonNullable<ExtraProps["node"]>
type HastParent = Pick<HastElement, "children">
type Direction = "ltr" | "rtl"

/** Runs from left to right in any language, and says nothing of the language around it. */
const CODE = new Set(["pre", "code"])

/** The ranges Unicode keeps for scripts written from right to left. */
const RTL_LETTER =
  /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u

const WORDS = new Intl.Segmenter(undefined, { granularity: "word" })

/** A web or mail address, or a path. */
const ADDRESS = /\w@|[\w:]\//

/** What a block says, but for the code in it. */
function textOf(block: HastParent): string {
  return block.children
    .map((child) => {
      if (child.type === "text") return child.value
      return child.type === "element" && !CODE.has(child.tagName) ? textOf(child) : ""
    })
    .join(" ")
}

/**
 * Which way a text runs: as its first word, until more of its words run the other way. Not by
 * letters, as the English terms in an Arabic sentence are long. And on a tie it stays as it is, so
 * a list of words and their meanings doesn't change sides with every word while it is written.
 */
function directionOf(text: string): Direction {
  if (!RTL_LETTER.test(text)) return "ltr"
  // An address says as little of the language around it as code does, and is many words.
  const said = text.replace(/[!-~]+/g, (run) => (ADDRESS.test(run) ? " " : run))
  const words = { ltr: 0, rtl: 0 }
  let direction: Direction | undefined
  for (const { segment } of WORDS.segment(said)) {
    const letter = /\p{L}/u.exec(segment)?.[0]
    if (!letter) continue
    const own = RTL_LETTER.test(letter) ? "rtl" : "ltr"
    words[own] += 1
    direction ??= own
    if (words[own] > words[direction]) direction = own
  }
  return direction ?? "ltr"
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
 * Gives each block of an answer the direction of its text. Streamdown's own `dir="auto"` looks at
 * the Markdown: it counts the letters of code whose end is still being written, so a list would
 * change sides with each command in it, and it gives nothing to what is inside a block.
 */
export function rehypeDirection() {
  return (tree: HastParent) => {
    for (const block of tree.children) {
      if (block.type !== "element") continue
      block.properties.dir = CODE.has(block.tagName) ? "ltr" : directionOf(textOf(block))
      if (block.properties.dir === "rtl") directInside(block)
    }
  }
}
