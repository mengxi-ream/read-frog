import type { Config } from "@/types/config/config"
import { env } from "@/env"
import { CHATGPT_DIRECTORY_URL, CLAUDE_DIRECTORY_URL } from "@/utils/constants/mcp"
import { hasNotebaseConnection } from "@/utils/notebase/connection"

/**
 * The features introduced on a website. The rules count them per feature, not per site: the
 * EPUB reader introduced on one ebook site counts on every ebook site, and the MCP server
 * introduced on ChatGPT counts on Claude too. Manga translation's is no card but an arrow
 * at its button (content-runtime/side/manga), under the same rules.
 */
export const SITE_INTRO_IDS = ["mcp", "paper", "ebook", "dictionary", "manga"] as const

export type SiteIntroId = (typeof SITE_INTRO_IDS)[number]

/** The features introduced by a card. */
export type SiteIntroCardId = Exclude<SiteIntroId, "manga">

/** What a card says: `siteIntro.<copy>` in the locales. ChatGPT and Claude name themselves. */
export type SiteIntroCopy = "mcpChatgpt" | "mcpClaude" | "paper" | "ebook" | "dictionary"

export interface SiteIntro {
  id: SiteIntroCardId
  copy: SiteIntroCopy
  /** Where the card's button goes, in a new tab. */
  href: string
  /** Whether the button leaves for another site, which its arrow says. */
  external: boolean
  /** Whether someone already does what the card would tell them about. */
  isKnown?: (config: Config) => boolean
  /**
   * The pages of its site the card may show on, by path. Left out, every page but a sign-in
   * or account page (`isSiteIntroPage`).
   */
  pages?: (pathname: string) => boolean
}

interface SiteIntroEntry {
  intro: SiteIntro
  matches: (hostname: string) => boolean
}

/**
 * A domain and every subdomain of it: only for a site whose subdomains are all that site, in
 * another language or country. Other sites list the hosts people read on with `hosts`, as
 * their other subdomains are for submitting papers, reviewing them, accounts or payments
 * (susy.mdpi.com, mts-ncomms.nature.com, my.eudic.net).
 */
function domains(...names: string[]) {
  return (hostname: string) =>
    names.some((name) => hostname === name || hostname.endsWith(`.${name}`))
}

/** These hostnames only, no other subdomain. */
function hosts(...names: string[]) {
  return (hostname: string) => names.includes(hostname)
}

/** The website's page, saying the visit came from this card, as the extension's other links do. */
function websiteLink(path: string, id: SiteIntroCardId) {
  const url = new URL(path, env.WXT_WEBSITE_URL)
  url.searchParams.set("from", `site_intro_${id}`)
  return url.toString()
}

const isAcademicSite = (hostname: string) =>
  hosts(
    "arxiv.org",
    "ar5iv.labs.arxiv.org",
    "www.sciencedirect.com",
    "www.nature.com",
    "link.springer.com",
    "www.semanticscholar.org",
    "openreview.net",
    "www.researchgate.net",
    "papers.ssrn.com",
    "www.biorxiv.org",
    "www.medrxiv.org",
    "www.tandfonline.com",
    "www.mdpi.com",
    "www.frontiersin.org",
    "journals.plos.org",
    "www.jstor.org",
    "www.science.org",
    // Science Partner Journals.
    "spj.science.org",
    "www.pnas.org",
    "aclanthology.org",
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
// right before the top-level domain, as in z-library.sk or www.libgen.is, with every subdomain,
// which is the same library in another language (zh.z-library.sk) or its reader. Not "zlib",
// which is zlib.net, the compression library's site. Not a name inside a longer label, as in
// 1library.net, or a subdomain of some other site, as in z-lib.example.com. Not "singlelogin",
// Z-Library's sign-in domain.
const SHADOW_LIBRARY_HOST = /(?:^|\.)(?:z-lib|z-library|zlibrary|1lib|annas-archive|libgen)\.[^.]+$/

const isEbookSite = (hostname: string) =>
  SHADOW_LIBRARY_HOST.test(hostname) ||
  hosts("www.gutenberg.org", "gutenberg.org", "standardebooks.org", "openlibrary.org")(hostname) ||
  // The Internet Archive's own site lends books; web.archive.org is its archive of web pages.
  hosts("archive.org", "www.archive.org")(hostname)

const isDictionarySite = (hostname: string) =>
  hosts(
    "www.merriam-webster.com",
    "www.oxfordlearnersdictionaries.com",
    "www.collinsdictionary.com",
    "www.ldoceonline.com",
    // Not www.eudic.net, the app's own page, or fanyi.eudic.net, which translates.
    "dict.eudic.net",
    "jisho.org",
    "www.wordreference.com",
    "www.vocabulary.com",
    "dictionary.cambridge.org",
    // Not fanyi.youdao.com, which translates: translation sites get no card.
    "youdao.com",
    "www.youdao.com",
    "dict.youdao.com",
  )(hostname) ||
  // A dictionary per language: en.dict.naver.com, korean.dict.naver.com...
  domains("dict.naver.com")(hostname)

/**
 * A page for signing in, signing up or an account: a whole segment of its path names one, as
 * in /login, /account/login, /auth/signin, /sign-in, arXiv's /user/ (where its sign-in lands),
 * or Atypon's /action/showLogin, /action/ssostart (signing in through an institution) and
 * /action/registration (Wiley, Taylor & Francis, ACM, Science, PNAS). What comes after a dot
 * doesn't count, as in /login.php or ResearchGate's /signup.SignUp.html. Only a whole segment:
 * a paper's title is in its path on ResearchGate and Semantic Scholar, as in
 * /publication/123_Authentication_for_All. A dictionary's entry for one of these words, as in
 * /dictionary/account, gets no card either; the next word looked up can.
 */
const ACCOUNT_PAGE_SEGMENTS = new Set([
  "login",
  "logout",
  "signin",
  "sign-in",
  "signup",
  "sign-up",
  "register",
  "registration",
  "account",
  "user",
  "auth",
  "showlogin",
  "ssostart",
])

function isAccountPage(pathname: string) {
  return pathname
    .toLowerCase()
    .split("/")
    .some((segment) => ACCOUNT_PAGE_SEGMENTS.has(segment.replace(/\..*$/, "")))
}

const SITE_INTRO_ENTRIES: readonly SiteIntroEntry[] = [
  {
    intro: {
      id: "mcp",
      copy: "mcpChatgpt",
      href: CHATGPT_DIRECTORY_URL,
      external: false,
      // In a chat only: a new one, one open, one with a GPT or in a project. Not the sign-in
      // page, a chat shared with a link, the GPT store, Codex, the plugins or the settings.
      pages: (pathname) => pathname === "/" || /^\/(?:c|g)\//.test(pathname),
    },
    matches: hosts("chatgpt.com"),
  },
  {
    intro: {
      id: "mcp",
      copy: "mcpClaude",
      href: CLAUDE_DIRECTORY_URL,
      external: false,
      // In a chat only: a new one, one open, or a project's. Not the sign-in page, the
      // directory the card leads to, Claude Code, a shared chat or the settings.
      pages: (pathname) => pathname === "/new" || /^\/(?:chat|project)\//.test(pathname),
    },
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

/**
 * Whether `intro` may show on the page at `pathname` of its site: one of its `pages`, and never
 * a page for signing in or an account.
 */
export function isSiteIntroPage(intro: SiteIntro, pathname: string): boolean {
  return !isAccountPage(pathname) && (intro.pages?.(pathname) ?? true)
}

export function isSiteIntroId(value: unknown): value is SiteIntroId {
  return typeof value === "string" && (SITE_INTRO_IDS as readonly string[]).includes(value)
}
