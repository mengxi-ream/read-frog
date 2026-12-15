// @vitest-environment jsdom

import type { ChatUIMessage } from "../types"
import { describe, expect, it } from "vitest"
import { htmlToReadablePage } from "../../html-to-markdown"
import { renderPageRead } from "../read-page"
import { parseWebAddress, seenWebAddresses, webAddressKey } from "../web-urls"

const key = (address: string) => webAddressKey(parseWebAddress(address)!)

const PAGE_URL = "https://facts.example.com/animals/frogs"

/** Links as pages have them, which Defuddle escapes or writes out as their own text. */
const LINKS = [
  "https://en.wikipedia.org/wiki/Frog_(disambiguation)",
  "https://learn.microsoft.com/previous-versions/aa365247(v=vs.85)",
  "https://github.com/froglab/croak",
  "https://example.com/",
  "https://en.wikipedia.org/wiki/Yahoo!",
  "https://en.wikipedia.org/wiki/Washington,_D.C.",
  "https://example.com/blog/what's-new",
  "https://example.com/search?q=frog&copy;=1",
]

const ARTICLE = `<!DOCTYPE html>
<html>
<head><title>Frogs | Animal Facts</title></head>
<body>
  <article>
    <h1>Frogs</h1>
    <p>Frogs are amphibians that live on every continent except Antarctica. Most species lay their eggs in water, and their tadpoles grow legs before they leave it.</p>
    <p>Not the band: see <a href="https://en.wikipedia.org/wiki/Frog_(disambiguation)">Frog (disambiguation)</a>. Old Windows file names are in <a href="https://learn.microsoft.com/previous-versions/aa365247(v=vs.85)">Naming Files</a>.</p>
    <p>The calls we recorded are at <a href="https://github.com/froglab/croak">https://github.com/froglab/croak</a>, and more on <a href="https://example.com/">https://example.com</a>.</p>
    <p>Frogs have been news on <a href="https://en.wikipedia.org/wiki/Yahoo!">Yahoo!</a>, and in <a href="https://en.wikipedia.org/wiki/Washington,_D.C.">Washington, D.C.</a>; see <a href="https://example.com/blog/what's-new">what's new</a> or <a href="https://example.com/search?q=frog&amp;copy;=1">search</a>.</p>
    <p>The common frog has a page of its own, https://en.wikipedia.org/wiki/Common_frog, written out.</p>
    <p>Frogs breathe through their skin as well as their lungs, which is why they need to stay moist. Many species are threatened by habitat loss and disease.</p>
  </article>
</body>
</html>`

describe("seenWebAddresses, for a page read_url read", () => {
  it("has the page's links as the page has them", async () => {
    const page = await htmlToReadablePage(ARTICLE, PAGE_URL, 10_000)
    // Defuddle writes them escaped, and a link whose text is its address twice.
    expect(page.markdown).toContain(String.raw`Frog_\(disambiguation\)`)
    expect(page.markdown).toContain(String.raw`Common\_frog`)
    expect(page.markdown).toContain(
      "[https://github.com/froglab/croak](https://github.com/froglab/croak)",
    )

    const messages: ChatUIMessage[] = [
      { id: "u", role: "user", parts: [{ type: "text", text: `What does ${PAGE_URL} say?` }] },
      {
        id: "a",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "read_url",
            toolCallId: "c",
            state: "output-available",
            input: { url: PAGE_URL },
            output: renderPageRead({ ...page, url: PAGE_URL }, {}),
          },
        ],
      },
    ]
    const seen = seenWebAddresses(messages)

    const links = [...LINKS, "https://en.wikipedia.org/wiki/Common_frog"]
    expect(links.map((link) => ({ link, seen: seen.has(key(link)) }))).toEqual(
      links.map((link) => ({ link, seen: true })),
    )
  })
})
