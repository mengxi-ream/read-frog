// @vitest-environment jsdom

import { describe, expect, it } from "vitest"
import { htmlToReadablePage } from "../html-to-markdown"

const ARTICLE = `<!DOCTYPE html>
<html>
<head>
  <title>Frogs | Animal Facts</title>
  <script>window.stolen = document.cookie</script>
</head>
<body>
  <nav><a href="/">Home</a> <a href="/about">About</a></nav>
  <article>
    <h1>Frogs</h1>
    <p>Frogs are amphibians that live on every continent except Antarctica. Most species lay their eggs in water, and their tadpoles grow legs before they leave it.</p>
    <p>Read more about <a href="/animals/toads">toads</a>, <a href="https://en.wikipedia.org/wiki/Frog">Wikipedia's article</a>, or the <a href="../diet.html">diet page</a>.</p>
    <p>Frogs breathe through their skin as well as their lungs, which is why they need to stay moist. Many species are threatened by habitat loss and disease.</p>
    <img src="/images/frog.jpg" onerror="window.ran = true" alt="A green frog">
  </article>
  <footer>© Animal Facts</footer>
</body>
</html>`

describe("htmlToReadablePage", () => {
  it("reads a fetched page's main content as Markdown, its links in full", async () => {
    const page = await htmlToReadablePage(
      ARTICLE,
      "https://facts.example.com/animals/frogs/index.html",
      10_000,
    )

    expect(page.title).toBe("Frogs | Animal Facts")
    expect(page.markdown).toContain("Frogs are amphibians")
    expect(page.markdown).toContain("(https://facts.example.com/animals/toads)")
    expect(page.markdown).toContain("(https://en.wikipedia.org/wiki/Frog)")
    expect(page.markdown).toContain("(https://facts.example.com/animals/diet.html)")
    expect(page.markdown).not.toContain("document.cookie")
    // The page's markup ran nothing.
    expect((window as { stolen?: unknown; ran?: unknown }).stolen).toBeUndefined()
    expect((window as { ran?: unknown }).ran).toBeUndefined()
  })

  it("keeps about the first `charLimit` characters of the text", async () => {
    const long = `<html><body><article>${Array.from(
      { length: 40 },
      (_, index) =>
        `<p>Paragraph ${index} about frogs and the ponds they live in, all year round.</p>`,
    ).join("")}</article></body></html>`

    const page = await htmlToReadablePage(long, "https://example.com/long", 500)

    expect(page.markdown).toContain("Paragraph 0")
    expect(page.markdown).not.toContain("Paragraph 39")
  })

  it("reads a page with no content Defuddle can find as its text, without its scripts", async () => {
    const page = await htmlToReadablePage(
      "<html><head><title>Bare</title></head><body><script>var secret = 1</script></body></html>",
      "https://example.com/bare",
      1_000,
    )

    expect(page.title).toBe("Bare")
    expect(page.markdown).not.toContain("secret")
  })
})
