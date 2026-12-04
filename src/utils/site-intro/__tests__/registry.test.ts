import type { Config } from "@/types/config/config"
import { describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { isShown } from "@/utils/features"
import { matchSiteIntro } from "../registry"

const copyFor = (hostname: string) => matchSiteIntro(hostname)?.copy

describe("matchSiteIntro", () => {
  it.each([
    ["chatgpt.com", "mcpChatgpt"],
    ["claude.ai", "mcpClaude"],
    ["arxiv.org", "paper"],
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
    ["www.pnas.org", "paper"],
    ["aclanthology.org", "paper"],
    ["scholar.google.com", "paper"],
    ["scholar.google.co.jp", "paper"],
    ["z-library.sk", "ebook"],
    ["www.z-library.sk", "ebook"],
    ["z-lib.gs", "ebook"],
    ["singlelogin.re", "ebook"],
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
    "singlelogin.example.com",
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

  it("ties the dictionary card to Custom AI Actions, whose built-in Dictionary it is about", () => {
    const customActionsOff: Config = { ...DEFAULT_CONFIG, customActions: { enabled: false } }
    const shows = (hostname: string, config: Config) =>
      isShown(config, matchSiteIntro(hostname)!.feature)

    expect(shows("dictionary.cambridge.org", DEFAULT_CONFIG)).toBe(true)
    expect(shows("dictionary.cambridge.org", customActionsOff)).toBe(false)
    // The others are about the website and the MCP server, which no Simple mode switch turns off.
    for (const hostname of ["chatgpt.com", "claude.ai", "arxiv.org", "annas-archive.org"]) {
      expect(shows(hostname, customActionsOff)).toBe(true)
    }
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
