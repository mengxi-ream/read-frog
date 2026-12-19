import type { Config } from "@/types/config/config"
import { describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { isSiteIntroPage, matchSiteIntro } from "../registry"

const copyFor = (hostname: string) => matchSiteIntro(hostname)?.copy

describe("matchSiteIntro", () => {
  it.each([
    ["chatgpt.com", "mcpChatgpt"],
    ["claude.ai", "mcpClaude"],
    ["arxiv.org", "paper"],
    ["ar5iv.labs.arxiv.org", "paper"],
    ["www.sciencedirect.com", "paper"],
    ["www.nature.com", "paper"],
    ["link.springer.com", "paper"],
    ["pubmed.ncbi.nlm.nih.gov", "paper"],
    ["pmc.ncbi.nlm.nih.gov", "paper"],
    ["www.semanticscholar.org", "paper"],
    ["openreview.net", "paper"],
    ["www.researchgate.net", "paper"],
    ["papers.ssrn.com", "paper"],
    ["ieeexplore.ieee.org", "paper"],
    ["dl.acm.org", "paper"],
    ["www.biorxiv.org", "paper"],
    ["www.medrxiv.org", "paper"],
    ["onlinelibrary.wiley.com", "paper"],
    ["www.tandfonline.com", "paper"],
    ["www.mdpi.com", "paper"],
    ["www.frontiersin.org", "paper"],
    ["journals.plos.org", "paper"],
    ["academic.oup.com", "paper"],
    ["www.jstor.org", "paper"],
    ["www.science.org", "paper"],
    ["spj.science.org", "paper"],
    ["www.pnas.org", "paper"],
    ["aclanthology.org", "paper"],
    ["scholar.google.com", "paper"],
    ["scholar.google.co.jp", "paper"],
    ["z-library.sk", "ebook"],
    ["www.z-library.sk", "ebook"],
    // The same library in another language, and its reader.
    ["zh.z-library.sk", "ebook"],
    ["reader.z-library.sk", "ebook"],
    ["z-lib.gs", "ebook"],
    ["1lib.sk", "ebook"],
    ["annas-archive.org", "ebook"],
    ["libgen.is", "ebook"],
    ["www.libgen.is", "ebook"],
    ["www.gutenberg.org", "ebook"],
    ["standardebooks.org", "ebook"],
    ["openlibrary.org", "ebook"],
    ["archive.org", "ebook"],
    ["www.archive.org", "ebook"],
    ["dictionary.cambridge.org", "dictionary"],
    ["www.merriam-webster.com", "dictionary"],
    ["www.oxfordlearnersdictionaries.com", "dictionary"],
    ["www.collinsdictionary.com", "dictionary"],
    ["www.ldoceonline.com", "dictionary"],
    ["dict.eudic.net", "dictionary"],
    ["jisho.org", "dictionary"],
    ["www.wordreference.com", "dictionary"],
    ["www.vocabulary.com", "dictionary"],
    ["www.youdao.com", "dictionary"],
    ["dict.youdao.com", "dictionary"],
    ["en.dict.naver.com", "dictionary"],
    ["korean.dict.naver.com", "dictionary"],
  ])("introduces something on %s", (hostname, copy) => {
    expect(copyFor(hostname)).toBe(copy)
  })

  it.each([
    // The compression library, which "zlib" would have matched.
    "zlib.net",
    // A shadow library's name inside a longer label: a document site, and look-alikes.
    "1library.net",
    "libgenomics.org",
    "jazz-lib.com",
    "x1lib.com",
    // A subdomain of some other site that happens to have the name.
    "z-lib.example.com",
    // Z-Library's sign-in domain.
    "singlelogin.re",
    // The Internet Archive's archive of web pages, not its books.
    "web.archive.org",
    // Book reviews, no books.
    "www.goodreads.com",
    // A translation site: no card on those.
    "fanyi.youdao.com",
    // Other AI chats: Read Frog is in no directory of theirs.
    "gemini.google.com",
    "chat.deepseek.com",
    "www.google.com",
    "www.readfrog.app",
    // Not a subdomain, only a name that ends the same way.
    "notarxiv.org",
    // Where papers are submitted and reviewed, not read.
    "susy.mdpi.com",
    "rp.tandfonline.com",
    "mts-ncomms.nature.com",
    "myfrontiers.frontiersin.org",
    "review.frontiersin.org",
    // Accounts and payments.
    "auth.mdpi.com",
    "payment.mdpi.com",
    "idp.nature.com",
    "hq.ssrn.com",
    // A dictionary's account, app and translation pages, its blog and forum.
    "my.eudic.net",
    "www.eudic.net",
    "fanyi.eudic.net",
    "blog.collinsdictionary.com",
    "forum.wordreference.com",
  ])("leaves %s alone", (hostname) => {
    expect(matchSiteIntro(hostname)).toBeUndefined()
  })

  it("reads a fully qualified hostname like any other", () => {
    expect(copyFor("arxiv.org.")).toBe("paper")
  })

  it("introduces MCP as one feature on ChatGPT and Claude, each with its own directory", () => {
    const chatgpt = matchSiteIntro("chatgpt.com")
    const claude = matchSiteIntro("claude.ai")

    expect(chatgpt?.id).toBe("mcp")
    expect(claude?.id).toBe("mcp")
    expect(chatgpt?.href).toMatch(/^https:\/\/chatgpt\.com\/plugins\//)
    expect(claude?.href).toBe("https://claude.ai/directory/read-frog")
  })

  it("links the website's pages, saying the visit came from the card", () => {
    const paper = new URL(matchSiteIntro("arxiv.org")!.href)
    const ebook = new URL(matchSiteIntro("annas-archive.org")!.href)

    expect(paper.pathname).toBe("/pdf-translation")
    expect(paper.searchParams.get("from")).toBe("site_intro_paper")
    expect(ebook.pathname).toBe("/epub-reader")
    expect(ebook.searchParams.get("from")).toBe("site_intro_ebook")
  })

  it("skips the dictionary card for someone who already saves to a notebase", () => {
    const intro = matchSiteIntro("dictionary.cambridge.org")!
    const connection = {
      notebaseId: "nb-1",
      notebaseNameSnapshot: "Words",
      connectedAccount: { id: "u-1", name: "Reader", email: "reader@example.com" },
      mappings: [],
    }
    const { selectionToolbar } = DEFAULT_CONFIG
    const withBuiltIn: Config = {
      ...DEFAULT_CONFIG,
      selectionToolbar: {
        ...selectionToolbar,
        builtInActions: {
          ...selectionToolbar.builtInActions,
          dictionary: {
            ...selectionToolbar.builtInActions.dictionary,
            notebaseConnection: connection,
          },
        },
      },
    }

    expect(intro.isKnown?.(DEFAULT_CONFIG)).toBe(false)
    expect(intro.isKnown?.(withBuiltIn)).toBe(true)
  })
})

describe("isSiteIntroPage", () => {
  const chatgpt = matchSiteIntro("chatgpt.com")!
  const claude = matchSiteIntro("claude.ai")!
  const paper = matchSiteIntro("www.researchgate.net")!

  it.each([
    "/",
    "/c/6a1f0c2e-1b2d-4c5e-9f00-123456789abc",
    "/g/g-abc123-auth-helper",
    "/g/g-abc123-auth-helper/c/6a1f0c2e",
    "/g/g-p-6a1f0c2e/project",
  ])("shows on ChatGPT's chat %s", (pathname) => {
    expect(isSiteIntroPage(chatgpt, pathname)).toBe(true)
  })

  it.each(["/auth/login", "/uc/6a1f0c2e", "/share/6a1f0c2e", "/gpts", "/codex", "/plugins"])(
    "leaves ChatGPT's %s alone",
    (pathname) => {
      expect(isSiteIntroPage(chatgpt, pathname)).toBe(false)
    },
  )

  it.each(["/new", "/chat/6a1f0c2e-1b2d", "/project/6a1f0c2e-1b2d"])(
    "shows on Claude's chat %s",
    (pathname) => {
      expect(isSiteIntroPage(claude, pathname)).toBe(true)
    },
  )

  it.each(["/login", "/", "/directory/read-frog", "/settings/profile", "/code", "/share/6a1f0c2e"])(
    "leaves Claude's %s alone",
    (pathname) => {
      expect(isSiteIntroPage(claude, pathname)).toBe(false)
    },
  )

  it.each([
    "/login",
    "/account/login",
    "/auth/signin",
    "/sign-in",
    "/signup",
    "/people/login",
    "/action/showLogin",
    "/action/ssostart",
    "/action/registration",
    "/user/",
    "/Login.aspx",
    "/signup.SignUp.html",
  ])("leaves a sign-in or account page alone: %s", (pathname) => {
    expect(isSiteIntroPage(paper, pathname)).toBe(false)
  })

  it.each([
    "/",
    "/publication/123456_Authentication_for_All",
    "/paper/Login-Free-Accounts/abc123",
    "/abs/2401.01234",
    "/signal-processing",
  ])("shows on another page, also with the words inside a segment: %s", (pathname) => {
    expect(isSiteIntroPage(paper, pathname)).toBe(true)
  })
})
