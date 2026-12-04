import type { Config } from "@/types/config/config"
import type { FeatureTag } from "@/utils/features"
import { env } from "@/env"
import { hasNotebaseConnection } from "@/utils/notebase/connection"

/**
 * The features a card on a website can introduce. The rules count them per feature, not
 * per site: the EPUB reader introduced on one ebook site counts on every ebook site, and
 * the MCP server introduced on ChatGPT counts on Claude too.
 */
export const SITE_INTRO_IDS = ["mcp", "paper", "ebook", "dictionary"] as const

export type SiteIntroId = (typeof SITE_INTRO_IDS)[number]

/** What a card says: `siteIntro.<copy>` in the locales. ChatGPT and Claude name themselves. */
export type SiteIntroCopy = "mcpChatgpt" | "mcpClaude" | "paper" | "ebook" | "dictionary"

export interface SiteIntro {
  id: SiteIntroId
  copy: SiteIntroCopy
  /** Where the card's button goes, in a new tab. */
  href: string
  /** Whether the button leaves for another site, which its arrow says. */
  external: boolean
  /**
   * The Simple mode features the card is about (utils/features.ts). It shows only while they are
   * on: nothing of a feature that is off shows on web pages, its card included.
   */
  feature?: FeatureTag
  /** Whether someone already does what the card would tell them about. */
  isKnown?: (config: Config) => boolean
}

interface SiteIntroEntry {
  intro: SiteIntro
  matches: (hostname: string) => boolean
}

/** A domain and every subdomain of it. */
function domains(...names: string[]) {
  return (hostname: string) =>
    names.some((name) => hostname === name || hostname.endsWith(`.${name}`))
}

/** These hostnames only, no other subdomain. */
function hosts(...names: string[]) {
  return (hostname: string) => names.includes(hostname)
}

/** The website's page, saying the visit came from this card, as the extension's other links do. */
function websiteLink(path: string, id: SiteIntroId) {
  const url = new URL(path, env.WXT_WEBSITE_URL)
  url.searchParams.set("from", `site_intro_${id}`)
  return url.toString()
}

// The directory pages the website's MCP page links to (apps/www/src/lib/mcp/directory-links.ts).
const CHATGPT_DIRECTORY_URL =
  "https://chatgpt.com/plugins/plugin_asdk_app_6a9e3034e4e48191b7588522549c6e8d"
const CLAUDE_DIRECTORY_URL = "https://claude.ai/directory/read-frog"

const isAcademicSite = (hostname: string) =>
  domains(
    "arxiv.org",
    "sciencedirect.com",
    "nature.com",
    "springer.com",
    "semanticscholar.org",
    "openreview.net",
    "researchgate.net",
    "ssrn.com",
    "biorxiv.org",
    "medrxiv.org",
    "tandfonline.com",
    "mdpi.com",
    "frontiersin.org",
    "plos.org",
    "jstor.org",
    "science.org",
    "pnas.org",
    "aclanthology.org",
  )(hostname) ||
  hosts(
    "pubmed.ncbi.nlm.nih.gov",
    "pmc.ncbi.nlm.nih.gov",
    "ieeexplore.ieee.org",
    "dl.acm.org",
    "onlinelibrary.wiley.com",
    "academic.oup.com",
  )(hostname) ||
  // Google Scholar lives on a domain per country: scholar.google.com, scholar.google.co.jp...
  /^scholar\.google\.[a-z.]+$/.test(hostname)

// Shadow libraries move between domains all the time, so they match by name: the whole label
// right before the top-level domain, as in z-library.sk or www.libgen.is. Not "zlib", which is
// zlib.net, the compression library's site. Not a name inside a longer label, as in 1library.net,
// or a subdomain of some other site, as in singlelogin.example.com.
const SHADOW_LIBRARY_HOST =
  /(?:^|\.)(?:z-lib|z-library|zlibrary|1lib|singlelogin|annas-archive|libgen)\.[^.]+$/

const isEbookSite = (hostname: string) =>
  SHADOW_LIBRARY_HOST.test(hostname) ||
  domains("gutenberg.org", "standardebooks.org", "openlibrary.org")(hostname) ||
  // The Internet Archive's own site lends books; web.archive.org is its archive of web pages.
  hosts("archive.org", "www.archive.org")(hostname)

const isDictionarySite = (hostname: string) =>
  domains(
    "merriam-webster.com",
    "oxfordlearnersdictionaries.com",
    "collinsdictionary.com",
    "ldoceonline.com",
    "eudic.net",
    "jisho.org",
    "wordreference.com",
    "vocabulary.com",
    "dict.naver.com",
  )(hostname) ||
  // Not fanyi.youdao.com, which translates: translation sites get no card.
  hosts("dictionary.cambridge.org", "youdao.com", "www.youdao.com", "dict.youdao.com")(hostname)

const SITE_INTRO_ENTRIES: readonly SiteIntroEntry[] = [
  {
    intro: { id: "mcp", copy: "mcpChatgpt", href: CHATGPT_DIRECTORY_URL, external: false },
    matches: hosts("chatgpt.com"),
  },
  {
    intro: { id: "mcp", copy: "mcpClaude", href: CLAUDE_DIRECTORY_URL, external: false },
    matches: hosts("claude.ai"),
  },
  {
    intro: {
      id: "paper",
      copy: "paper",
      href: websiteLink("/pdf-translation", "paper"),
      external: true,
    },
    matches: isAcademicSite,
  },
  {
    intro: {
      id: "ebook",
      copy: "ebook",
      href: websiteLink("/epub-reader", "ebook"),
      external: true,
    },
    matches: isEbookSite,
  },
  {
    intro: {
      id: "dictionary",
      copy: "dictionary",
      href: websiteLink("/docs/notebase/save-from-extension", "dictionary"),
      external: true,
      // Looking words up on the page and saving them is the built-in Dictionary, a custom AI action.
      feature: "customActions",
      // The card is about saving words to a notebase, which they have set up already.
      isKnown: (config) => hasNotebaseConnection(config.selectionToolbar),
    },
    matches: isDictionarySite,
  },
]

/** The card for a page on `hostname`, if its site gets one. */
export function matchSiteIntro(hostname: string): SiteIntro | undefined {
  // `location.hostname` keeps the trailing dot of a fully qualified name.
  const normalized = hostname.toLowerCase().replace(/\.$/, "")
  return SITE_INTRO_ENTRIES.find((entry) => entry.matches(normalized))?.intro
}

export function isSiteIntroId(value: unknown): value is SiteIntroId {
  return typeof value === "string" && (SITE_INTRO_IDS as readonly string[]).includes(value)
}
