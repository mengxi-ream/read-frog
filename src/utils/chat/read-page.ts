import type { ChatToolOutput } from "./types"
import { sliceTextFrom, truncateText } from "@/utils/truncate-text"
import { estimateTokens, lengthWithinTokens, truncateToTokens } from "./tokens"

/**
 * The most page text one `read_page` call returns, in tokens as
 * `estimateTokens` counts them: some 12,000 characters of English, or 4,000 of
 * Chinese, Japanese or Korean. A tool's result stays in the conversation for
 * every later step, so it is kept small when it is made rather than cut
 * afterwards: changing an earlier message later would make a provider that
 * cached the conversation read it all again.
 */
export const PAGE_PART_MAX_TOKENS = 4_000

/** The most of a page that is split into parts at all: as much text as 35 full parts hold. */
const PAGE_MAX_TOKENS = 35 * PAGE_PART_MAX_TOKENS

/** The most characters `PAGE_MAX_TOKENS` can be, which is all the page's reader hands over. */
export const PAGE_MAX_CHARS = 3 * PAGE_MAX_TOKENS

const FIND_MAX_PASSAGES = 20
const FIND_PASSAGE_MAX_TOKENS = 500
const OUTLINE_TITLES_PER_PART = 6
const TITLE_MAX_CHARS = 80

export interface ExtractedPage {
  title: string
  url: string
  /** The page's main content as Markdown. */
  markdown: string
}

interface PageSection {
  /** The heading the section starts with, or "" for text before the first heading. */
  title: string
  text: string
}

export interface PagePart {
  /** The headings in the part, in order. */
  titles: string[]
  text: string
}

/**
 * A `read_page` call's arguments as the model wrote them. The tool asks for a
 * number and a string, and nothing holds a model to that.
 */
export interface ReadPageRequest {
  part?: unknown
  find?: unknown
}

const HEADING = /^#{1,6}\s+(\S.*)$/
const CODE_FENCE = /^\s*(```|~~~)/

function headingTitle(line: string): string | null {
  const match = HEADING.exec(line)
  if (!match) return null
  const title = match[1]!
    // [text](url) reads as its text.
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#]+/g, "")
    .trim()
  return truncateText(title, TITLE_MAX_CHARS)
}

function normalize(markdown: string): string {
  return truncateToTokens(
    markdown
      .replace(/\r\n?/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
    PAGE_MAX_TOKENS,
  )
}

function splitIntoSections(markdown: string): PageSection[] {
  const sections: PageSection[] = []
  let title = ""
  let lines: string[] = []
  let inCode = false

  const close = () => {
    const text = lines.join("\n").trim()
    if (text) sections.push({ title, text })
    lines = []
  }

  for (const line of markdown.split("\n")) {
    if (CODE_FENCE.test(line)) inCode = !inCode
    const heading = inCode ? null : headingTitle(line)
    if (heading !== null) {
      close()
      title = heading
    }
    lines.push(line)
  }
  close()
  return sections
}

/** Where to cut `text` so the first piece comes to at most `maxTokens`: a paragraph, a line, a sentence or a space. */
function cutPoint(text: string, maxTokens: number): number {
  const maxChars = lengthWithinTokens(text, maxTokens)
  const window = text.slice(0, maxChars)
  // A cut in the first half would leave a piece much shorter than it may be.
  const floor = Math.floor(maxChars / 2)
  for (const boundary of ["\n\n", "\n", ". ", "。", " "]) {
    const index = window.lastIndexOf(boundary)
    if (index >= floor) return index + boundary.length
  }
  return truncateText(text, maxChars).length
}

function splitLongSection(section: PageSection, maxTokens: number): PageSection[] {
  const pieces: PageSection[] = []
  let rest = section.text
  while (estimateTokens(rest) > maxTokens) {
    const cut = cutPoint(rest, maxTokens)
    pieces.push({ title: section.title, text: rest.slice(0, cut).trim() })
    rest = rest.slice(cut).trim()
  }
  if (rest) pieces.push({ title: section.title, text: rest })
  return pieces
}

/**
 * A page's Markdown as parts of at most `maxTokens`: whole sections, as many
 * as fit, in order. A section longer than a part is cut at a paragraph.
 */
export function splitPageIntoParts(markdown: string, maxTokens = PAGE_PART_MAX_TOKENS): PagePart[] {
  const sections = splitIntoSections(normalize(markdown)).flatMap((section) =>
    splitLongSection(section, maxTokens),
  )

  const parts: PagePart[] = []
  let current: PagePart | null = null
  let currentTokens = 0
  for (const section of sections) {
    const tokens = estimateTokens(section.text)
    // One token for the blank line between sections.
    if (current && currentTokens + 1 + tokens <= maxTokens) {
      current.text += `\n\n${section.text}`
      currentTokens += 1 + tokens
    } else {
      current = { titles: [], text: section.text }
      currentTokens = tokens
      parts.push(current)
    }
    if (section.title && current.titles.at(-1) !== section.title) {
      current.titles.push(section.title)
    }
  }
  return parts
}

function partLabel(part: PagePart): string {
  if (part.titles.length === 0) {
    const firstLine = part.text.split("\n").find((line) => line.trim()) ?? ""
    const start = truncateText(firstLine.trim(), TITLE_MAX_CHARS)
    return start.length < firstLine.trim().length ? `${start}…` : start
  }
  const shown = part.titles.slice(0, OUTLINE_TITLES_PER_PART).join(" · ")
  const more = part.titles.length - OUTLINE_TITLES_PER_PART
  return more > 0 ? `${shown} · and ${more} more` : shown
}

function header(page: ExtractedPage): string {
  return `Title: ${page.title}\nURL: ${page.url}`
}

function wrapContent(text: string): string {
  // A page that closed the block itself would pass what follows it as something other than page text.
  const content = text.replace(/<\s*\/\s*page_content\s*>/gi, "<\\/page_content>")
  return `<page_content>\n${content}\n</page_content>`
}

function renderOutline(parts: readonly PagePart[], shown: number): string {
  return parts
    .map(
      (part, index) =>
        `${index + 1}. ${partLabel(part)} (${part.text.length} characters)${index === shown ? " <- below" : ""}`,
    )
    .join("\n")
}

function renderPart(page: ExtractedPage, parts: readonly PagePart[], index: number): string {
  if (parts.length === 1) {
    return `${header(page)}\nThe whole page, ${parts[0]!.text.length} characters.\n\n${wrapContent(parts[0]!.text)}`
  }
  const total = parts.reduce((sum, part) => sum + part.text.length, 0)
  return [
    header(page),
    `The page has ${total} characters, in ${parts.length} parts. Part ${index + 1} is below. Read another with { "part": n }, or search every part with { "find": "words" }. Earlier parts may be dropped from the conversation when it runs long, so note what matters as you read.`,
    `Parts:\n${renderOutline(parts, index)}`,
    wrapContent(parts[index]!.text),
  ].join("\n\n")
}

function passageAround(paragraph: string, matchIndex: number): string {
  if (estimateTokens(paragraph) <= FIND_PASSAGE_MAX_TOKENS) return paragraph
  // A third of the passage is what comes before the words it was found by.
  const lead = lengthWithinTokens(
    paragraph.slice(0, matchIndex),
    Math.floor(FIND_PASSAGE_MAX_TOKENS / 3),
    { fromEnd: true },
  )
  const start = matchIndex - lead
  const rest = sliceTextFrom(paragraph, start)
  const passage = truncateToTokens(rest, FIND_PASSAGE_MAX_TOKENS)
  return `${start > 0 ? "…" : ""}${passage}${passage.length < rest.length ? "…" : ""}`
}

/**
 * Lower case to match by, a character for each character of the text, so that
 * where a match is in the folded text is where it is in the text. `toLowerCase`
 * alone makes two of "İ", an "i" and a dot above, which moves every match after
 * one and keeps "istanbul" from finding "İstanbul".
 */
function foldCase(text: string): string {
  return text.replace(/\u0130/g, "i").toLowerCase()
}

/**
 * The passages of the page with `query`'s words. What comes back does not say
 * the words again, as the model has them in its call: a result cut to fit the
 * step (`admitToolOutputs`) could keep only the start of an address in them,
 * which `seenWebAddresses` would take for one the page brought in.
 */
function renderFind(page: ExtractedPage, parts: readonly PagePart[], query: string): string {
  const needle = foldCase(query.trim())
  const words = [...new Set(needle.split(/\s+/).filter(Boolean))]
  // A model searches with a handful of keywords as often as with a phrase, so
  // a passage counts with half of the words or more, not only with all of them.
  const enoughWords = Math.ceil(words.length / 2)
  const exact: string[] = []
  const loose: { passage: string; words: number }[] = []

  parts.forEach((part, partIndex) => {
    let heading = ""
    for (const paragraph of part.text.split("\n\n")) {
      const title = headingTitle(paragraph.split("\n")[0] ?? "")
      if (title !== null) heading = title
      const haystack = foldCase(paragraph)
      const label = `[Part ${partIndex + 1}${heading ? ` · ${heading}` : ""}]`
      const index = haystack.indexOf(needle)
      if (index !== -1) {
        exact.push(`${label}\n${passageAround(paragraph, index)}`)
        continue
      }
      const present = words.filter((word) => haystack.includes(word))
      if (words.length > 1 && present.length >= enoughWords) {
        loose.push({
          passage: `${label}\n${passageAround(paragraph, haystack.indexOf(present[0]!))}`,
          words: present.length,
        })
      }
    }
  })

  // Passages with the words as written come first, then the ones with the most of them.
  const found = [...exact, ...loose.sort((a, b) => b.words - a.words).map(({ passage }) => passage)]
  if (found.length === 0) {
    return `${header(page)}\n\nNothing on the page matches those words. Try fewer or other words, or read the parts: there are ${parts.length}.`
  }

  const shown: string[] = []
  let tokens = 0
  for (const passage of found.slice(0, FIND_MAX_PASSAGES)) {
    const passageTokens = estimateTokens(passage)
    if (tokens + passageTokens > PAGE_PART_MAX_TOKENS && shown.length > 0) break
    shown.push(passage)
    tokens += passageTokens
  }
  const count =
    shown.length < found.length
      ? `${found.length} passages match; the best ${shown.length} are below.`
      : `${found.length} ${found.length === 1 ? "passage matches" : "passages match"}.`
  return `${header(page)}\n${count}\n\n${wrapContent(shown.join("\n\n"))}`
}

/** What `read_page` answers for a page that was read. */
export function renderPageRead(page: ExtractedPage, request: ReadPageRequest): ChatToolOutput {
  const parts = splitPageIntoParts(page.markdown)
  if (parts.length === 0) {
    return {
      text: `${header(page)}\n\nThe page has no text that could be read.`,
      isError: true,
      outcome: "empty",
    }
  }

  // A `find` that is no string is read as none, as the panel reads it for the
  // call's title. What comes back is then the whole page, or one part of it
  // with how to search the others.
  const find = typeof request.find === "string" ? request.find.trim() : ""
  if (find) {
    return { text: renderFind(page, parts, find) }
  }

  const part = request.part ?? 1
  // A part's number written as a string is still that part.
  const index = typeof part === "number" || typeof part === "string" ? Number(part) - 1 : Number.NaN
  if (!Number.isInteger(index) || index < 0 || index >= parts.length) {
    return {
      text: `${header(page)}\n\nThere is no part ${JSON.stringify(part)}. The page has ${parts.length} ${parts.length === 1 ? "part" : "parts"}:\n${renderOutline(parts, -1)}`,
      isError: true,
    }
  }
  return { text: renderPart(page, parts, index) }
}
