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
import { createIdlePacer, createWorkPacer, pauseIfBudgetSpent } from "@/utils/scheduler"
import { sleep } from "@/utils/sleep"
import { readDeclaredLanguage } from "@/utils/text-languages/language-list"
import {
  MAX_CHARACTERS_READ,
  MIN_SHARE,
  profileLanguages,
  takeSample,
} from "@/utils/text-languages/language-profile"
import { cutIntoParts } from "@/utils/text-languages/text-parts"
import { isSamePageUrl } from "@/utils/url"

/** With less text than this in its main content, a page is told by all of its text. */
const MIN_MAIN_CHARACTERS = 200

/** A page is read no further than this: the browser waits while its elements are walked. */
const MAX_CHARACTERS_WALKED = 200_000

const LANGUAGE_META_KEYS = new Set([
  "content-language",
  "dc.language",
  "dcterms.language",
  "inlanguage",
  "language",
  "og:locale",
])

// A country menu says nothing about the page.
const UNREAD_TAGS = new Set([...DONT_WALK_AND_TRANSLATE_TAGS, "IFRAME", "SELECT"])

const AROUND_CONTENT_TAGS = new Set(["HEADER", "FOOTER", "NAV"])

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

interface TextBlock {
  /** Its text without code, which is in no language. */
  text: string
  /** All its characters but the spaces: what a paragraph is found by. */
  characters: string
}

interface PageText {
  /** The start of the main content, or of all the text on a page with next to no content. */
  main: TextBlock[]
  /** What stands around it (headers, menus and footers), and what comes after it. */
  rest: TextBlock[]
}

function withoutSpaces(text: string): string {
  return text.replace(/\s+/g, "")
}

/** As many of these blocks as `MAX_CHARACTERS_READ` allows, and at least one. */
function takeStart(blocks: TextBlock[]): TextBlock[] {
  let length = 0
  const end = blocks.findIndex(({ text }, index) => {
    length += text.length
    return index > 0 && length > MAX_CHARACTERS_READ
  })
  return end < 0 ? blocks : blocks.slice(0, end)
}

/** The page's text in blocks, as it was before page translation. */
export function readPageText(doc: Document): PageText {
  const content: TextBlock[] = []
  const around: TextBlock[] = []
  const preformatted: TextBlock[] = []
  const shadowRoots: { root: ShadowRoot; target: TextBlock[] }[] = []
  const originals = new Map<Node, string>()
  let text = ""
  let textAndCode = ""
  let walked = 0

  const add = (value: string, { isCode = false } = {}) => {
    if (!isCode) text += value
    textAndCode += value
    walked += value.length
  }
  const endBlock = (target: TextBlock[]) => {
    const characters = withoutSpaces(textAndCode)
    if (characters) {
      const spaced = text.replace(/\s+/g, " ").trim()
      target.push({ text: spaced.slice(0, MAX_CHARACTERS_READ), characters })
    }
    text = textAndCode = ""
  }

  const read = (parent: Node, target: TextBlock[]) => {
    collectSwappedOriginals(parent, originals)
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (walked >= MAX_CHARACTERS_WALKED) return
      if (node.nodeType === Node.TEXT_NODE) {
        add(originals.get(node) ?? (node as Text).data)
        continue
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue
      const element = node as HTMLElement
      if (element.tagName === "CODE") {
        add(element.textContent ?? "", { isCode: true })
        continue
      }
      const isPreformatted = element.tagName === "PRE"
      if (!isPreformatted && UNREAD_TAGS.has(element.tagName)) continue
      if (element.classList.contains(CONTENT_WRAPPER_CLASS)) {
        for (const original of getTranslationOnlyOriginals(element) ?? []) {
          if (!original.isConnected) add(original.textContent ?? "")
        }
        continue
      }
      const isAround = AROUND_CONTENT_TAGS.has(element.tagName)
      const ownTarget = isPreformatted ? preformatted : isAround ? around : target
      if (element.shadowRoot) shadowRoots.push({ root: element.shadowRoot, target: ownTarget })
      if (INLINE_TAGS.has(element.tagName)) {
        read(element, target)
        continue
      }
      endBlock(target)
      read(element, ownTarget)
      endBlock(ownTarget)
    }
  }

  if (doc.body) {
    read(doc.body, content)
    endBlock(content)
  }
  // Read last, as the paragraph that their element stands in does not hold their text. Each can add
  // more of them.
  for (const { root, target } of shadowRoots) {
    read(root, target)
    endBlock(target)
  }

  const contentLength = content.reduce((total, block) => total + block.text.length, 0)
  if (contentLength < MIN_MAIN_CHARACTERS) {
    // PRE mostly holds code, but all the text of a text/plain page is in one.
    const all = [...content, ...around, ...preformatted]
    const main = takeStart(all)
    return { main, rest: all.slice(main.length) }
  }
  const main = takeStart(content)
  return { main, rest: [...around, ...content.slice(main.length)] }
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

/** One of the two parts of a page's text, and the languages it holds. */
interface PagePart {
  /** All its characters but the spaces. */
  characters: string
  /** Told when they are first asked for, from what the part held at `toldFrom`. */
  getLanguages: (pause: Pause) => Promise<LanguageProfile>
  toldFrom: { characters: string; declared: DeclaredLanguage | null }
}

export interface PageLanguages {
  /** Of the main part: what the page is in. */
  profile: LanguageProfile
  main: PagePart
  rest: PagePart
}

async function profileBlocks(
  blocks: TextBlock[],
  declared: DeclaredLanguage | null,
  pause: Pause,
): Promise<LanguageProfile> {
  const pieces: TextPart[][] = []
  for (const text of takeSample(blocks.map((block) => block.text))) {
    pieces.push(cutIntoParts(text))
    await pause()
  }
  return profileLanguages(pieces, declared, pause)
}

/**
 * Whether the languages told of a part still hold. A feed has a little more text at every read: with
 * less than `MIN_SHARE` of it new, another language can hardly have become a real part of it.
 */
function isStillRight(last: PagePart, characters: string, declared: DeclaredLanguage | null) {
  const { toldFrom } = last
  const added = characters.length - toldFrom.characters.length
  return (
    added <= toldFrom.characters.length * MIN_SHARE &&
    characters.startsWith(toldFrom.characters) &&
    dequal(toldFrom.declared, declared)
  )
}

function createPart(
  blocks: TextBlock[],
  declared: DeclaredLanguage | null,
  last?: PagePart,
): PagePart {
  const characters = blocks.map((block) => block.characters).join("")
  if (last && isStillRight(last, characters, declared)) return { ...last, characters }
  let languages: Promise<LanguageProfile> | undefined
  return {
    characters,
    getLanguages: (pause) => (languages ??= profileBlocks(blocks, declared, pause)),
    toldFrom: { characters, declared },
  }
}

/** `last` saves telling the languages again of a page that is much the same. */
export async function detectPageLanguages(
  doc: Document,
  pause: Pause,
  last?: PageLanguages,
): Promise<PageLanguages> {
  await pause()
  const text = readPageText(doc)
  const declared = readPageDeclaration(doc)
  const main = createPart(text.main, declared, last?.main)
  const rest = createPart(text.rest, declared, last?.rest)
  return { profile: await main.getLanguages(pause), main, rest }
}

/**
 * The languages of the part of the page that this text stands in. Null when neither part holds the
 * text, which does not mean that it is new: no read has the title, the options of a SELECT, a PRE
 * beside other content or the end of a very long page. And a paragraph comes here without its
 * hidden words and its formulas, which the read may have.
 */
export async function getLanguagesAround(
  { main, rest }: PageLanguages,
  text: string,
): Promise<LanguageProfile | null> {
  const characters = withoutSpaces(text)
  const part = [main, rest].find((candidate) => candidate.characters.includes(characters))
  if (!part) return null
  const pacer = createWorkPacer()
  return part.getLanguages(() => pauseIfBudgetSpent(pacer))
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

/** For a paragraph not found in the last read. Those that come in the meantime share the read. */
export function readPageAgain(): Promise<PageLanguages> {
  const sinceLastRead = performance.now() - (latestRead?.startedAt ?? 0)
  nextRead ??= sleep(Math.max(0, MIN_MS_BETWEEN_READS - sinceLastRead)).then(() => {
    nextRead = undefined
    return finishRead(startRead())
  })
  return nextRead
}
