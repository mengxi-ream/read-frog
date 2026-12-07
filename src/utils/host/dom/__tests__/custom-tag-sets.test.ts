// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { PARAGRAPH_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { extractTextContent, walkAndLabelElement } from "../traversal"

function setUrl(url: string) {
  // jsdom exposes location as read-only; override via defineProperty
  Object.defineProperty(window, "location", {
    value: new URL(url),
    writable: true,
  })
}

function configWithDisabledBuiltInRules(ids: string[]): Config {
  const config = structuredClone(DEFAULT_CONFIG)
  config.siteRules = { userRules: [], disabledBuiltInRules: ids }
  return config
}

// End-to-end coverage for the sillytavern built-in rule (issue #1951):
// `dontWalkButTranslateTags.remove: ["CODE"]` turns <code> into a normally
// walked inline element on localhost, so a code-only <p> gets labeled and
// its narration text reaches extraction.
describe("sillytavern tag-set rule (#1951)", () => {
  it("labels a code-only paragraph on localhost", () => {
    setUrl("http://localhost:8000/")
    document.body.innerHTML = `<div class="mes_text"><p><code>The wind howled through the pass.</code></p></div>`
    const container = document.body.firstElementChild as HTMLElement
    const p = container.querySelector("p")!

    walkAndLabelElement(container, "walk-1", DEFAULT_CONFIG)

    expect(p.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
    expect(extractTextContent(p, DEFAULT_CONFIG)).toBe("The wind howled through the pass.")
  })

  it("keeps mixed paragraphs intact, code text included", () => {
    setUrl("http://localhost:8000/")
    document.body.innerHTML = `<div class="mes_text"><p>before <code>mid</code> after</p></div>`
    const container = document.body.firstElementChild as HTMLElement
    const p = container.querySelector("p")!

    walkAndLabelElement(container, "walk-2", DEFAULT_CONFIG)

    expect(p.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
    expect(extractTextContent(p, DEFAULT_CONFIG)).toBe("before mid after")
  })

  it("still blocks fenced code blocks at the PRE level", () => {
    setUrl("http://localhost:8000/")
    document.body.innerHTML = `<div class="mes_text"><pre><code>const fenced = true</code></pre></div>`
    const container = document.body.firstElementChild as HTMLElement
    const pre = container.querySelector("pre")!
    const blocked: HTMLElement[] = []

    walkAndLabelElement(container, "walk-3", DEFAULT_CONFIG, {
      onBlockedElement: (element) => blocked.push(element),
    })

    expect(blocked).toContain(pre)
    expect(pre.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
    expect(container.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
  })

  it("keeps the default CODE behavior on other hosts", () => {
    setUrl("https://example.org/article")
    document.body.innerHTML = `<div class="mes_text"><p><code>The wind howled through the pass.</code></p></div>`
    const container = document.body.firstElementChild as HTMLElement
    const p = container.querySelector("p")!

    walkAndLabelElement(container, "walk-4", DEFAULT_CONFIG)

    expect(p.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
  })

  it("restores the default behavior when the built-in rule is disabled", () => {
    setUrl("http://localhost:8000/")
    document.body.innerHTML = `<div class="mes_text"><p><code>The wind howled through the pass.</code></p></div>`
    const container = document.body.firstElementChild as HTMLElement
    const p = container.querySelector("p")!

    walkAndLabelElement(container, "walk-5", configWithDisabledBuiltInRules(["sillytavern"]))

    expect(p.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
  })
})

// End-to-end coverage for the bugzilla-comments built-in rule (issue #2686):
// stock Bugzilla renders each comment as <pre class="bz_comment_text">, which
// the default PRE block skipped. The rule walks that <pre> and nothing else.
describe("bugzilla-comments rule (#2686)", () => {
  const BUG_PAGE = `
    <div class="bz_comment_table">
      <div class="bz_comment bz_first_comment" id="c0">
        <pre class="bz_comment_text" id="comment_text_0">The system fails to boot.

It hangs right after the initramfs loads.</pre>
      </div>
      <div class="bz_comment" id="c1">
        <pre class="bz_comment_text" id="comment_text_1">Still broken with <a href="/show_bug.cgi?id=2">bug 2</a> applied.</pre>
      </div>
    </div>
    <pre id="patch">--- a/init.c
+++ b/init.c</pre>
    <div class="comment-text markdown-body"><pre><code>const fenced = true</code></pre></div>
  `

  function walkBugPage(config: Config) {
    document.body.innerHTML = BUG_PAGE
    const blocked: HTMLElement[] = []
    walkAndLabelElement(document.body, "walk-bugzilla", config, {
      onBlockedElement: (element) => blocked.push(element),
    })
    return {
      blocked,
      comments: [...document.querySelectorAll<HTMLElement>("pre.bz_comment_text")],
      patch: document.getElementById("patch")!,
      fenced: document.querySelector<HTMLElement>(".markdown-body pre")!,
    }
  }

  for (const url of [
    "https://bugs.gentoo.org/988058",
    "https://bugzilla.kernel.org/show_bug.cgi?id=213143",
    "https://gcc.gnu.org/bugzilla/show_bug.cgi?id=100000",
  ]) {
    it(`walks only the comment <pre> on ${url}`, () => {
      setUrl(url)
      const { blocked, comments, patch, fenced } = walkBugPage(DEFAULT_CONFIG)

      for (const comment of comments) {
        expect(blocked).not.toContain(comment)
        expect(comment.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(true)
      }
      expect(extractTextContent(comments[1]!, DEFAULT_CONFIG)).toBe(
        "Still broken with bug 2 applied.",
      )
      expect(blocked).toContain(patch)
      expect(blocked).toContain(fenced)
      expect(patch.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
      expect(fenced.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
    })
  }

  it("keeps a bz_comment_text <pre> blocked outside Bugzilla bug pages", () => {
    setUrl("https://example.com/forum/thread/1")
    const { blocked, comments } = walkBugPage(DEFAULT_CONFIG)

    for (const comment of comments) {
      expect(blocked).toContain(comment)
      expect(comment.hasAttribute(PARAGRAPH_ATTRIBUTE)).toBe(false)
    }
  })

  it("restores the default behavior when the built-in rule is disabled", () => {
    setUrl("https://bugs.gentoo.org/988058")
    const { blocked, comments } = walkBugPage(configWithDisabledBuiltInRules(["bugzilla-comments"]))

    for (const comment of comments) {
      expect(blocked).toContain(comment)
    }
  })
})
