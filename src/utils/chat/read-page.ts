import type { ChatToolOutput } from "./types"
import { sliceTextFrom, truncateText } from "@/utils/truncate-text"

/**
 * The most page text one `read_page` call returns. A tool's result stays in the
 * conversation for every later step, so it is kept small when it is made rather
 * than cut afterwards: changing an earlier message later would make a provider
 * that cached the conversation read it all again.
 */
export const PAGE_PART_MAX_CHARS = 12_000

/** The most of a page that is split into parts at all: some 35 parts. */
export const PAGE_MAX_CHARS = 400_000

const FIND_MAX_PASSAGES = 20
const FIND_PASSAGE_MAX_CHARS = 1_500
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

export interface ReadPageRequest {
  part?: number
  find?: string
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
  return truncateText(
    markdown
      .replace(/\r\n?/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
    PAGE_MAX_CHARS,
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

/** Where to cut `text` so the first piece holds at most `maxChars`: a paragraph, a line, a sentence or a space. */
function cutPoint(text: string, maxChars: number): number {
  const window = text.slice(0, maxChars)
  // A cut in the first half would leave a piece much shorter than it may be.
  const floor = Math.floor(maxChars / 2)
  for (const boundary of ["\n\n", "\n", ". ", "。", " "]) {
    const index = window.lastIndexOf(boundary)
    if (index >= floor) return index + boundary.length
  }
  return truncateText(text, maxChars).length
}

function splitLongSection(section: PageSection, maxChars: number): PageSection[] {
  const pieces: PageSection[] = []
  let rest = section.text
  while (rest.length > maxChars) {
    const cut = cutPoint(rest, maxChars)
    pieces.push({ title: section.title, text: rest.slice(0, cut).trim() })
    rest = rest.slice(cut).trim()
  }
  if (rest) pieces.push({ title: section.title, text: rest })
  return pieces
}

/**
 * A page's Markdown as parts of at most `maxChars`: whole sections, as many as
 * fit, in order. A section longer than a part is cut at a paragraph.
 */
export function splitPageIntoParts(markdown: string, maxChars = PAGE_PART_MAX_CHARS): PagePart[] {
  const sections = splitIntoSections(normalize(markdown)).flatMap((section) =>
    splitLongSection(section, maxChars),
  )

  const parts: PagePart[] = []
  let current: PagePart | null = null
  for (const section of sections) {
    // Two characters for the blank line between sections.
    if (current && current.text.length + 2 + section.text.length <= maxChars) {
      current.text += `\n\n${section.text}`
    } else {
      current = { titles: [], text: section.text }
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
  if (paragraph.length <= FIND_PASSAGE_MAX_CHARS) return paragraph
  const start = Math.max(0, matchIndex - Math.floor(FIND_PASSAGE_MAX_CHARS / 3))
  const rest = sliceTextFrom(paragraph, start)
  const passage = truncateText(rest, FIND_PASSAGE_MAX_CHARS)
  return `${start > 0 ? "…" : ""}${passage}${passage.length < rest.length ? "…" : ""}`
}

function renderFind(page: ExtractedPage, parts: readonly PagePart[], query: string): string {
  const needle = query.trim().toLowerCase()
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
      const haystack = paragraph.toLowerCase()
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
    return `${header(page)}\n\nNothing on the page matches "${query.trim()}". Try fewer or other words, or read the parts: there are ${parts.length}.`
  }

  const shown: string[] = []
  let chars = 0
  for (const passage of found.slice(0, FIND_MAX_PASSAGES)) {
    if (chars + passage.length > PAGE_PART_MAX_CHARS && shown.length > 0) break
    shown.push(passage)
    chars += passage.length
  }
  const count =
    shown.length < found.length
      ? `${found.length} passages match "${query.trim()}"; the best ${shown.length} are below.`
      : `${found.length} ${found.length === 1 ? "passage matches" : "passages match"} "${query.trim()}".`
  return `${header(page)}\n${count}\n\n${wrapContent(shown.join("\n\n"))}`
}

/** What `read_page` answers for a page that was read. */
export function renderPageRead(page: ExtractedPage, request: ReadPageRequest): ChatToolOutput {
  const parts = splitPageIntoParts(page.markdown)
  if (parts.length === 0) {
    return { text: `${header(page)}\n\nThe page has no text that could be read.`, isError: true }
  }

  if (request.find?.trim()) {
    return { text: renderFind(page, parts, request.find) }
  }

  const index = (request.part ?? 1) - 1
  if (!Number.isInteger(index) || index < 0 || index >= parts.length) {
    return {
      text: `${header(page)}\n\nThere is no part ${request.part}. The page has ${parts.length} ${parts.length === 1 ? "part" : "parts"}:\n${renderOutline(parts, -1)}`,
      isError: true,
    }
  }
  return { text: renderPart(page, parts, index) }
}
