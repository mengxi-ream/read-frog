import type { LanguageTag } from "@read-frog/definitions"
import type { ExtraProps } from "streamdown/core"
import { getLanguageDirection } from "@read-frog/definitions"

type HastElement = NonNullable<ExtraProps["node"]>
type HastParent = Pick<HastElement, "children">
type HastNode = HastElement["children"][number]
export type Direction = ReturnType<typeof getLanguageDirection>

/** Runs from left to right in any language, and says nothing of the language around it. */
const CODE = new Set(["pre", "code"])

/** The ranges Unicode keeps for scripts written from right to left. */
const RTL_LETTER =
  /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u

const WORDS = new Intl.Segmenter(undefined, { granularity: "word" })

/** A web or mail address, or a path. Words have a slash between them too: "he/she", "pen/pencil". */
const ADDRESS = /\w@|(?:^|\W)\/\w|\w\.\w.*\/|\/.*\w\.\w/

/** What stands on lines of its own, and the box of a task, which stands beside its words. */
const BLOCKS = new Set(
  "p h1 h2 h3 h4 h5 h6 ul ol li table thead tbody tr th td blockquote pre hr input".split(" "),
)

/** What parts a word from its meaning; a bracket, unless the sentence goes on after it. */
const BETWEEN_SIDES = /\s[-–—]+\s|[:：=→]|[(（](?![^()（）]*[)）][\s,.،]*\p{L})/u

/**
 * Which way the user reads: as the language they translate into, or from right to left if that is
 * how their question starts.
 */
export function readerDirection(targetCode: LanguageTag, question: string): Direction {
  const letter = /\p{L}/u.exec(question)?.[0] ?? ""
  return RTL_LETTER.test(letter) ? "rtl" : getLanguageDirection(targetCode)
}

/** The text of a block, but for the code in it. */
function textOf(block: HastParent): string {
  return block.children
    .map((child) => {
      if (child.type === "text") return child.value
      return child.type === "element" && !CODE.has(child.tagName) ? textOf(child) : ""
    })
    .join(" ")
}

/** Without its addresses: they say as little of the language around them as code does. */
function saidIn(block: HastParent): string {
  return textOf(block).replace(/[!-~]+/g, (run) => (ADDRESS.test(run) ? " " : run))
}

function elementsIn(parent: HastParent): HastElement[] {
  return parent.children.filter((child) => child.type === "element")
}

/**
 * The rows of a table and the lines of a list or a heading, each as what stands side by side in it:
 * its cells, or a word and its meaning. An item's own list and its next paragraph are on lines of
 * their own. Any other block is one line with one side: what it has in brackets or after a colon is
 * a part of what it says.
 */
function linesOf(block: HastElement): string[][] {
  if (block.tagName === "table") {
    return elementsIn(block)
      .flatMap(elementsIn)
      .map((row) => elementsIn(row).map(saidIn))
  }
  const said = saidIn(block)
  if (!/^(?:[uo]l|h\d)$/.test(block.tagName)) return [[said]]
  return said.split("\n").map((line) => line.split(BETWEEN_SIDES))
}

/** How many words of a text run each way, for someone who reads `reader`. */
function countWords(text: string, reader: Direction): Record<Direction, number> {
  const count = { ltr: 0, rtl: 0 }
  for (const { segment } of WORDS.segment(text)) {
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
 * Chat often puts two languages side by side, a word and its meaning, and then the words say little:
 * one side that is all in the user's language is enough, however long the others are. The first line
 * with a word that runs as the user reads decides for all of them, so that they stay where they are
 * while the next ones are written.
 */
function directionOf(block: HastElement, reader: Direction): Direction {
  if (!RTL_LETTER.test(textOf(block))) return "ltr"
  const other = reader === "rtl" ? "ltr" : "rtl"
  for (const line of linesOf(block)) {
    const sides = line.map((side) => countWords(side, reader))
    const inLine = (dir: Direction) => sides.reduce((sum, count) => sum + count[dir], 0)
    if (inLine(reader) === 0) continue
    const hasOwnSide = sides.some((count) => count[reader] > 0 && count[other] === 0)
    return hasOwnSide || inLine(other) < 2 * inLine(reader) ? reader : other
  }
  return other
}

/** Whether a text has letters, and all of them run this way. */
function runsAll(text: string, dir: Direction): boolean {
  const letters = text.match(/\p{L}/gu) ?? []
  return (
    letters.length > 0 && letters.every((letter) => RTL_LETTER.test(letter) === (dir === "rtl"))
  )
}

function isBlock(node: HastNode): boolean {
  return node.type === "element" && BLOCKS.has(node.tagName)
}

/**
 * What in a block has to say its direction too. So do words that fill a cell, an item or a
 * paragraph and run the other way: their full stop would come before them. They do it in a span,
 * as they stay on the side the block is on.
 */
function directInside(block: HastElement, dir: Direction): void {
  for (const child of elementsIn(block)) {
    if (CODE.has(child.tagName)) child.properties.dir = "ltr"
    else directInside(child, dir)
    // Its scroll button goes by it.
    if (child.tagName === "table") child.properties.dir = dir
  }
  // Not in a bold word and the like: it would part from the words around it.
  if (!isBlock(block)) return
  const other = dir === "rtl" ? "ltr" : "rtl"
  const runs: HastNode[][] = []
  for (const child of block.children) {
    const run = runs.at(-1)
    if (run && !isBlock(run[0]!) && !isBlock(child)) run.push(child)
    else runs.push([child])
  }
  block.children = runs.flatMap((run) =>
    !isBlock(run[0]!) && runsAll(textOf({ children: run }), other)
      ? [{ type: "element", tagName: "span", properties: { dir: other }, children: run }]
      : run,
  )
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
      const dir = CODE.has(block.tagName) ? "ltr" : directionOf(block, reader)
      block.properties.dir = dir
      if (RTL_LETTER.test(textOf(block))) directInside(block, dir)
    }
  }
}
