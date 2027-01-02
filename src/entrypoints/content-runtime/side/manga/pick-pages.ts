import type { MangaPageElement, Size } from "./page-geometry"
import type { MangaSite } from "@/utils/manga/site"
import { isFrontPage } from "@/utils/manga/site"
import { imageAddress, isLoaded } from "./capture"
import { isShown, ownSize } from "./page-geometry"
import { isReadingSize, linkedPage, withoutCovers } from "./reading-page"

// Picks a chapter's pages from the page alone, for a site none of our rules works on. Nothing it
// picks is translated till the reader has seen the pages framed and said yes. From then on more
// pictures like them are, unasked, and what it picks on other chapters of the site (controller.ts).

/** What the controller goes by where no rule names the site: every page of it is picked. */
export const UNRULED_SITE: MangaSite = {
  ruleIds: [],
  imageSelector: ":not(*)",
  canvas: false,
  strips: false,
  rightToLeft: null,
  holder: null,
  curtain: null,
  nextPage: null,
  loadsInOrder: false,
  ignoreSources: [],
}

/** A site's own surroundings, where no page is. */
const NOT_CONTENT =
  "header,nav,footer,aside,[role=navigation],[role=banner],[role=contentinfo],[role=complementary]"
/** Smaller than this on screen, a picture is none of a chapter's pages. */
const MIN_DISPLAY_PX = 150
/** How far up from a picture its reader's box is looked for. */
const MAX_LEVELS = 9
/** An address shown this often is a placeholder: a reader shows it till each page comes. */
const PLACEHOLDER_TIMES = 3
/** As many text nodes are read at most, from the start of the box that holds the pictures. */
const MAX_TEXT_NODES = 4000
/** With more text to a picture than this, in characters, it is an article. */
const MOST_TEXT_PER_PAGE = 250

const CHAPTER =
  /\b(?:chapter|chap|chapitre|episode|capitulo|capítulo|capitolo|kapitel|bolum|bölüm|chuong|chương|ch|ep)[\s._/-]*\d|(?:глава|الفصل)[\s._/-]*\d|第\s*[\d一二三四五六七八九十百]+\s*[话話章回巻卷]|\d+\s*[화권회]|[?&](?:chapter|episode|ep)_?(?:id|no)?=/i
const READER =
  /\/(?:read|reader|viewer?|chapters?|episodes?|g|gallery|ler|leer|lector|lire|baca|view)(?:[/_.-]|\d|$)/i
const MANGA =
  /manga|manhwa|manhua|webtoon|webcomic|comics?\b|doujin|hentai|toon|komik|漫画|漫畫|マンガ|まんが|コミック|웹툰|만화|同人/i

const PRODUCT =
  '[itemtype$="/Product"],meta[property="product:price:amount"],meta[property="og:type"][content^="product"]'
const PRODUCT_OR_ARTICLE_DATA =
  /"@type"\s*:\s*\[?\s*"(?:Product|ProductGroup|Recipe|NewsArticle|Hotel|Offer)"/

export interface PickedPages {
  /** In the document's order. */
  pages: MangaPageElement[]
  /** The innermost element that holds them all. */
  holder: Element | null
  /** The reader cuts each page into strips and lays them over its box: none of them is a page. */
  strips: boolean
  /** The text among the pages, in characters to a page. */
  text: number
}

const NOTHING: PickedPages = { pages: [], holder: null, strips: false, text: 0 }

interface Picture {
  element: MangaPageElement
  rect: DOMRect
}

/** The address of a picture's file; null for a canvas. */
function addressOf(element: MangaPageElement): string | null {
  return element instanceof HTMLImageElement ? imageAddress(element) : null
}

/** An animated picture's file: an advert, among pages. */
function isGif(element: MangaPageElement): boolean {
  return /\.gif(?:$|[?#])/i.test(addressOf(element) ?? "")
}

function isPlaceholderAddress(address: string): boolean {
  return /^data:image\/(?:svg|gif)|\.svg(?:$|[?#])/i.test(address)
}

/**
 * Whether two pictures in one place show one page: some sites lay a canvas over each picture, or
 * the picture itself again. Taken for two, it would be translated, and counted, twice.
 */
function areOnePage(one: MangaPageElement, other: MangaPageElement): boolean {
  // Either may be in a wrapper of its own. Those of two pages may lie in one place too, in a stack.
  const share = one.parentElement?.contains(other) || other.parentElement?.contains(one)
  if (one === other || !share) return false
  const [address, otherAddress] = [addressOf(one), addressOf(other)]
  const isCanvasOverPicture = (address === null) !== (otherAddress === null)
  if (!isCanvasOverPicture && (address === null || address !== otherAddress)) return false
  const [a, b] = [one.getBoundingClientRect(), other.getBoundingClientRect()]
  return [a.left - b.left, a.top - b.top, a.width - b.width, a.height - b.height].every(
    (off) => Math.abs(off) <= 2,
  )
}

/** `pictures` with each page once: by the one that shows, or if both do, by the site's own file. */
export function withoutDoubles(pictures: readonly MangaPageElement[]): MangaPageElement[] {
  const rank = (element: MangaPageElement) =>
    (isShown(element) ? 0 : 2) + (addressOf(element) === null ? 1 : 0)
  return pictures.filter((element, index) => {
    const isWorse = (other: MangaPageElement, at: number) =>
      areOnePage(element, other) && (rank(element) - rank(other) || index - at) > 0
    return !pictures.some(isWorse)
  })
}

/** Found to be placeholders: one is still one as the last page comes, which it stands for alone. */
const placeholders = new Set<string>()

/** The pictures large enough to be pages, once they are there. */
function largePictures(): MangaPageElement[] {
  const found: MangaPageElement[] = []
  const toCome = new Set<MangaPageElement>()
  const times = new Map<string, number>()
  for (const element of document.querySelectorAll<MangaPageElement>("img,canvas")) {
    const shown = element.getBoundingClientRect()
    if (shown.width < MIN_DISPLAY_PX || shown.height < MIN_DISPLAY_PX) continue
    if (element.closest(NOT_CONTENT)) continue
    if (element instanceof HTMLImageElement && !element.complete) {
      toCome.add(element)
    } else {
      const { width, height } = ownSize(element)
      if (width < 200 || height < 100 || !isLoaded(element)) continue
    }
    if (element instanceof HTMLImageElement) {
      const address = imageAddress(element)
      if (!address || isPlaceholderAddress(address)) continue
      const time = (times.get(address) ?? 0) + 1
      times.set(address, time)
      if (time >= PLACEHOLDER_TIMES) placeholders.add(address)
    }
    found.push(element)
  }
  const pictures = found.filter((element) => !placeholders.has(addressOf(element) ?? ""))
  // Those to come count till here: a canvas over one isn't a page of its own meanwhile.
  return withoutDoubles(pictures).filter((element) => !toCome.has(element))
}

/** Wider than this to its height, one or two pictures are banners; more may be a page in strips. */
const BANNER_SHAPE = 2

const isAbout = (a: number, b: number, part: number) => Math.abs(a / b - 1) <= part
const areaOf = (pictures: readonly Picture[]) =>
  pictures.reduce((sum, { rect }) => sum + rect.width * rect.height, 0)

/**
 * Whether a picture can be a double page in a reader that shows a single one as large as `page`:
 * as high, or lower where the reader's column isn't twice as wide.
 */
function isDouble(shown: Size, page: Size): boolean {
  const shape = shown.width / shown.height
  const pageShape = page.width / page.height
  return (
    // An advert of three to two comes close to two pages of most scans.
    isAbout(shape, pageShape * 2, 0.05) &&
    shown.width > page.width &&
    shown.height < page.height * 1.05
  )
}

/** Whether two pictures can be pages of one reader: as wide, or a page and a double one. */
function isShownAlike(a: Size, b: Size): boolean {
  return isAbout(a.width, b.width, 0.1) || isDouble(a, b) || isDouble(b, a)
}

/** Whether a picture can be another page of a reader that shows one as large as `page`. */
function isLikePage(shown: Size, page: Size): boolean {
  return isShownAlike(shown, page) || isAbout(shown.height, page.height, 0.05)
}

/** Splits the pictures by what may be one reader's: each is shown like another of its group. */
function alikeGroups(pictures: readonly Picture[]): Picture[][] {
  const left = new Set(pictures)
  return pictures.flatMap((first) => {
    if (!left.delete(first)) return []
    const group = new Set([first])
    // One that is added to the group is gone through too.
    for (const { rect } of group) {
      for (const other of left) {
        if (!isShownAlike(other.rect, rect)) continue
        left.delete(other)
        group.add(other)
      }
    }
    return [pictures.filter((picture) => group.has(picture))]
  })
}

/**
 * The pictures without covers and banners, which are told by those shown like them: beside a page
 * that is a link to the next one, an advert may be none, and the covers of other works lead away.
 */
function withoutLinks(pictures: readonly Picture[]): Picture[] {
  const pages = new Set(
    alikeGroups(pictures).flatMap((group) => [
      ...withoutCovers(new Set(group.map(({ element }) => element)), isReadingSize),
    ]),
  )
  return pictures.filter(({ element }) => pages.has(element))
}

function isBanner({ rect }: Picture): boolean {
  return rect.width >= rect.height * BANNER_SHAPE
}

/** Of `pictures`, those shown alike that take the most room. */
function largestGroup(pictures: readonly Picture[]): Picture[] {
  return alikeGroups(pictures).reduce((largest, group) =>
    areaOf(group) > areaOf(largest) ? group : largest,
  )
}

/** The text that shows between a group's first picture and its last, or beside a single one. */
function textAmong(holder: Element, group: readonly Picture[]): number {
  const [first, last] = [group[0]!.element, group.at(-1)!.element]
  const walker = document.createTreeWalker(holder, NodeFilter.SHOW_TEXT)
  let length = 0
  for (let read = 0; read < MAX_TEXT_NODES; read++) {
    const node = walker.nextNode() as Text | null
    if (!node) break
    const text = node.data.trim()
    const parent = node.parentElement
    if (text.length < 2 || !parent || parent.matches("script,style,noscript,template,option")) {
      continue
    }
    if (first !== last) {
      if (!(first.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) continue
      if (last.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) break
    }
    if (isShown(parent)) length += text.length
  }
  return length
}

/** The largest group of pictures shown alike in each box: each once, with the innermost one. */
function groupsByHolder(pictures: readonly Picture[]): { holder: Element; group: Picture[] }[] {
  const held = new Map<Element, Picture[]>()
  for (const picture of pictures) {
    let holder = picture.element.parentElement
    for (let level = 0; holder && level < MAX_LEVELS; level++) {
      const inIt = held.get(holder)
      if (inIt) inIt.push(picture)
      else held.set(holder, [picture])
      if (holder === document.body) break
      holder = holder.parentElement
    }
  }
  const groups = new Map<string, { holder: Element; group: Picture[] }>()
  for (const [holder, inIt] of held) {
    const group = largestGroup(inIt)
    const key = group.map((picture) => pictures.indexOf(picture)).join()
    // A picture before the group may have had the boxes around it looked at first.
    const known = groups.get(key)
    if (!known || known.holder.contains(holder)) groups.set(key, { holder, group })
  }
  return [...groups.values()].filter(({ group }) => {
    const isReadable = group.some(({ element }) => isReadingSize(element))
    return isReadable && (group.length > 2 || !group.every(isBanner))
  })
}

/** Whether these are the strips of cut pages: lying across, each laid over a box. */
function areStrips(pages: readonly MangaPageElement[]): boolean {
  const strips = pages.filter((element) => {
    const { width, height } = ownSize(element)
    return width / height > 1.4 && getComputedStyle(element).position === "absolute"
  })
  return strips.length >= 3 && strips.length >= pages.length * 0.6
}

/**
 * The pictures that are most likely the chapter's pages: a large group, with little text in it.
 * With the sizes of its pages so far in `known`, only pictures like those.
 */
export function pickMangaPages(known: readonly Size[] = []): PickedPages {
  const large = largePictures().map((element) => ({
    element,
    rect: element.getBoundingClientRect(),
  }))
  const pictures = withoutLinks(large).filter(
    ({ rect }) => known.length === 0 || known.some((page) => isLikePage(rect, page)),
  )
  const groups = groupsByHolder(pictures).map(({ holder, group }) => {
    return { holder, group, text: textAmong(holder, group) / group.length }
  })
  // An article's pictures may each have a box of its own, where there is no text. Two alike tell
  // little: there may be pages between them that are still to load, each with its caption.
  const ofArticles = new Set(
    groups.flatMap(({ holder, group }) => {
      const figures = group.filter((picture) => !isBanner(picture))
      if (figures.length < 3) return []
      return textAmong(holder, figures) / figures.length > MOST_TEXT_PER_PAGE ? figures : []
    }),
  )
  let best: { score: number; picked: PickedPages } | null = null
  for (const { holder, group, text } of groups) {
    if (group.length === 1 && ofArticles.has(group[0]!)) continue
    // One long strip counts for no more than a few pages.
    const area = group.reduce(
      (sum, { rect }) => sum + rect.width * Math.min(rect.height, rect.width * 6),
      0,
    )
    const score = area / (1 + text / 60)
    if (best && score <= best.score) continue
    const elements = group.map(({ element }) => element)
    const still = elements.filter((element) => !isGif(element))
    const pages = still.length > 0 ? still : elements
    best = { score, picked: { pages, holder, strips: false, text } }
  }
  if (!best) return NOTHING
  return { ...best.picked, strips: areStrips(best.picked.pages) }
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** Whether the page's address or title says that it is a chapter, or anything of manga. */
function namesManga(): boolean {
  const { host, pathname, search, hash } = window.location
  const address = decoded(pathname + search + hash)
  const headings = [...document.querySelectorAll("h1,h2")].slice(0, 3)
  const title = [document.title, ...headings.map((heading) => heading.textContent)].join(" ")
  return (
    CHAPTER.test(address) ||
    CHAPTER.test(title) ||
    READER.test(pathname) ||
    MANGA.test(`${host}${address}${title}`)
  )
}

function isProductOrArticle(): boolean {
  if (document.querySelector(PRODUCT)) return true
  const data = document.querySelectorAll('script[type="application/ld+json"]')
  return [...data].some((script) => PRODUCT_OR_ARTICLE_DATA.test(script.textContent ?? ""))
}

/** The pages of what may be a chapter: enough to ask the reader whether it is. */
export function pickChapter(): PickedPages | null {
  // Most pages are done with here, before any picture is looked at.
  if (isFrontPage(window.location.href) || !namesManga() || isProductOrArticle()) return null
  const picked = pickMangaPages()
  return picked.pages.length > 0 && picked.text <= MOST_TEXT_PER_PAGE ? picked : null
}

/** The pictures around the pages picked that may be more of them once they are loaded. */
export function pointedAtIn({ holder }: PickedPages): MangaPageElement[] {
  const pictures = [...(holder?.querySelectorAll<MangaPageElement>("img,canvas") ?? [])]
  return pictures.filter((picture) => !linkedPage(picture) && !picture.closest(NOT_CONTENT))
}
