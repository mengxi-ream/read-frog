import type { DeclaredLanguage } from "@/utils/text-languages/language-list"
import type { LanguageProfile, Pause } from "@/utils/text-languages/language-profile"
import type { TextPart } from "@/utils/text-languages/text-parts"
import { dequal } from "dequal"
import { CONTENT_WRAPPER_CLASS } from "@/utils/constants/dom-labels"
import { DONT_WALK_AND_TRANSLATE_TAGS } from "@/utils/constants/dom-rules"
import {
  collectSwappedOriginals,
  getTranslationOnlyOriginals,
} from "@/utils/host/translate/core/translation-state"
import { createIdlePacer } from "@/utils/scheduler"
import { sleep } from "@/utils/sleep"
import { readDeclaredLanguage } from "@/utils/text-languages/language-list"
import { MAX_CHARACTERS_READ, profileLanguages } from "@/utils/text-languages/language-profile"
import { cutIntoParts } from "@/utils/text-languages/text-parts"
import { isSamePageUrl } from "@/utils/url"

/** With less text than this in its main content, a page is read whole. */
const MIN_MAIN_CHARACTERS = 200

const LANGUAGE_META_KEYS = new Set([
  "content-language",
  "dc.language",
  "dcterms.language",
  "inlanguage",
  "language",
  "og:locale",
])

// A country menu says nothing about the page, and code is in no language.
const UNREAD_TAGS = new Set([...DONT_WALK_AND_TRANSLATE_TAGS, "CODE", "IFRAME", "SELECT"])

// PRE mostly holds code, but all the text of a text/plain page is in one.
const OUTSIDE_MAIN_TAGS = new Set(["HEADER", "FOOTER", "NAV", "PRE"])

// Any other element ends a block of text. Told by the tag: reading computed styles would make every
// page work them out once more.
const INLINE_TAGS = new Set([
  "A",
  "ABBR",
  "B",
  "BDI",
  "BDO",
  "BIG",
  "CITE",
  "DEL",
  "DFN",
  "EM",
  "FONT",
  "I",
  "INS",
  "KBD",
  "MARK",
  "NOBR",
  "Q",
  "RUBY",
  "S",
  "SAMP",
  "SMALL",
  "SPAN",
  "STRIKE",
  "STRONG",
  "SUB",
  "SUP",
  "TIME",
  "TT",
  "U",
  "VAR",
  "WBR",
])

interface TextBlocks {
  blocks: string[]
  length: number
}

/**
 * The page's text in blocks, as it was before page translation: the main content, or all of it on
 * a page with next to none. Reading stops after `MAX_CHARACTERS_READ`.
 */
export function readPageText(doc: Document): string[] {
  const main: TextBlocks = { blocks: [], length: 0 }
  const outside: TextBlocks = { blocks: [], length: 0 }
  const originals = new Map<Node, string>()
  let block = ""

  const endBlock = (target: TextBlocks) => {
    const text = block.replace(/\s+/g, " ").trim().slice(0, MAX_CHARACTERS_READ)
    block = ""
    if (!text || target.length >= MAX_CHARACTERS_READ) return
    target.blocks.push(text)
    target.length += text.length
  }

  const read = (parent: Node, target: TextBlocks) => {
    collectSwappedOriginals(parent, originals)
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (main.length >= MAX_CHARACTERS_READ) return
      if (node.nodeType === Node.TEXT_NODE) {
        block += originals.get(node) ?? (node as Text).data
        continue
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue
      const element = node as HTMLElement
      const isOutsideMain = OUTSIDE_MAIN_TAGS.has(element.tagName)
      if (!isOutsideMain && UNREAD_TAGS.has(element.tagName)) continue
      if (element.classList.contains(CONTENT_WRAPPER_CLASS)) {
        for (const original of getTranslationOnlyOriginals(element) ?? []) {
          if (!original.isConnected) block += original.textContent ?? ""
        }
        continue
      }
      if (INLINE_TAGS.has(element.tagName)) {
        read(element, target)
        continue
      }
      endBlock(target)
      const childTarget = isOutsideMain ? outside : target
      read(element, childTarget)
      endBlock(childTarget)
    }
  }

  if (doc.body) {
    read(doc.body, main)
    endBlock(main)
  }
  return main.length >= MIN_MAIN_CHARACTERS ? main.blocks : [...main.blocks, ...outside.blocks]
}

function readPageDeclaration(doc: Document): DeclaredLanguage | null {
  const labels = [doc.documentElement?.getAttribute("lang")]
  for (const meta of doc.querySelectorAll("meta")) {
    const isAboutLanguage = ["http-equiv", "name", "property", "itemprop"].some((attribute) =>
      LANGUAGE_META_KEYS.has(meta.getAttribute(attribute)?.trim().toLowerCase() ?? ""),
    )
    if (isAboutLanguage) labels.push(meta.getAttribute("content"))
  }
  for (const label of labels) {
    const declared = readDeclaredLanguage(label)
    if (declared) return declared
  }
  return null
}

/** What the page's languages are told from. */
interface PageSource {
  /** Without its spaces. */
  text: string
  declared: DeclaredLanguage | null
}

export interface PageLanguages {
  profile: LanguageProfile
  source: PageSource
}

function withoutSpaces(text: string): string {
  return text.replace(/\s+/g, "")
}

/** Whether the page held this text when it was read. */
export function hasSeen({ source }: PageLanguages, paragraph: string): boolean {
  return source.text.includes(withoutSpaces(paragraph))
}

/** `last` is given back when nothing has changed since: to read the page again then costs little. */
export async function detectPageLanguages(
  doc: Document,
  pause: Pause,
  last?: PageLanguages,
): Promise<PageLanguages> {
  await pause()
  const blocks = readPageText(doc)
  const source = { text: withoutSpaces(blocks.join("")), declared: readPageDeclaration(doc) }
  if (last && dequal(last.source, source)) return last

  const pieces: TextPart[][] = []
  for (const block of blocks) {
    pieces.push(cutIntoParts(block))
    await pause()
  }
  return { profile: await profileLanguages(pieces, source.declared, pause), source }
}

interface PageRead {
  url: string
  startedAt: number
  languages: Promise<PageLanguages>
  /** Once it is finished. */
  result?: PageLanguages
  hurry: () => void
}

// Of this frame. While the page is read again, paragraphs go by the last finished read.
let finishedRead: PageRead | undefined
let latestRead: PageRead | undefined
let nextRead: Promise<PageLanguages> | undefined

function startRead(): PageRead {
  const { pause, hurry } = createIdlePacer()
  const read: PageRead = {
    url: window.location.href,
    startedAt: performance.now(),
    languages: detectPageLanguages(document, pause, finishedRead?.result),
    hurry,
  }
  latestRead = read
  void read.languages.then((result) => {
    read.result = result
    if (latestRead === read) finishedRead = read
  })
  return read
}

function finishRead(read: PageRead): Promise<PageLanguages> {
  read.hurry()
  return read.languages
}

/** Reads the page this frame shows, or reads it again. In idle time, unless somebody waits for it. */
export function readPageLanguages({ isAwaited }: { isAwaited: boolean }): Promise<PageLanguages> {
  const read = startRead()
  return isAwaited ? finishRead(read) : read.languages
}

/** For a paragraph that waits to be translated. A page nobody has read yet is read now. */
export function getPageLanguages(): Promise<PageLanguages> {
  const read = [finishedRead, latestRead].find(
    (candidate) => candidate && isSamePageUrl(candidate.url, window.location.href),
  )
  return finishRead(read ?? startRead())
}

/** A page that keeps changing is read no more often than this. */
const MIN_MS_BETWEEN_READS = 500

/** For a paragraph the last read has not seen. Those that come in the meantime share the read. */
export function readPageAgain(): Promise<PageLanguages> {
  const sinceLastRead = performance.now() - (latestRead?.startedAt ?? 0)
  nextRead ??= sleep(Math.max(0, MIN_MS_BETWEEN_READS - sinceLastRead)).then(() => {
    nextRead = undefined
    return finishRead(startRead())
  })
  return nextRead
}
