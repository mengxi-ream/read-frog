import { describe, expect, it } from "vitest"
import {
  buildSelectionToolbarCustomActionSystemPrompt,
  countSelectionToolbarCustomActionPromptParts,
  replaceSelectionToolbarCustomActionPromptTokens,
  truncateContextTextForCustomAction,
} from "../custom-action-prompt"

describe("replaceSelectionToolbarCustomActionPromptTokens", () => {
  const baseTokens = {
    selection: "hello",
    paragraphs: "hello world paragraph",
    targetLanguage: "English",
    webTitle: "Test Page",
    webUrl: "https://example.com/article?id=1",
    webContent: "Test page content",
  }

  it("replaces selection and paragraphs tokens", () => {
    const result = replaceSelectionToolbarCustomActionPromptTokens(
      "selection={{selection}}, paragraphs={{paragraphs}}",
      baseTokens,
    )

    expect(result).toBe("selection=hello, paragraphs=hello world paragraph")
  })

  it("replaces targetLanguage, webTitle, webUrl, and webContent tokens", () => {
    const result = replaceSelectionToolbarCustomActionPromptTokens(
      "Target language: {{targetLanguage}}, Page: {{webTitle}}, Url: {{webUrl}}, Content: {{webContent}}",
      baseTokens,
    )

    expect(result).toBe(
      "Target language: English, Page: Test Page, Url: https://example.com/article?id=1, Content: Test page content",
    )
  })

  it("leaves unrelated text unchanged", () => {
    const result = replaceSelectionToolbarCustomActionPromptTokens("plain text", baseTokens)

    expect(result).toBe("plain text")
  })

  it("puts a selection that holds tokens in as it is (Featurebase #4434)", () => {
    const tokens = {
      ...baseTokens,
      selection: "Use {{webTitle}}, {{webUrl}} and {{webContent}} in a prompt",
      paragraphs: "Around it: {{selection}} and {{targetLanguage}}",
    }

    const result = replaceSelectionToolbarCustomActionPromptTokens(
      "Explain {{selection}} from {{paragraphs}} in {{targetLanguage}}",
      tokens,
    )

    expect(result).toBe(`Explain ${tokens.selection} from ${tokens.paragraphs} in English`)
  })
})

describe("buildSelectionToolbarCustomActionSystemPrompt", () => {
  const baseTokens = {
    selection: "hello",
    paragraphs: "hello world paragraph",
    targetLanguage: "English",
    webTitle: "Test Page",
    webUrl: "https://example.com/article?id=1",
    webContent: "Test page content",
  }

  it("appends structured output contract with resolved fields and defaults", () => {
    const result = buildSelectionToolbarCustomActionSystemPrompt(
      "system={{paragraphs}}",
      baseTokens,
      [
        { name: "Definition", type: "string", description: "" },
        { name: "Score", type: "number", description: "" },
      ],
    )

    expect(result).toContain("system=hello world paragraph")
    expect(result).toContain("## Structured Output Contract")
    expect(result).toContain('- key: "Definition"')
    expect(result).toContain("  type: string")
    expect(result).toContain('- key: "Score"')
    expect(result).toContain("  type: number")
    expect(result).toContain("  nullable: true")
    expect(result).toContain('  description: ""')
  })

  it("includes description in contract when provided", () => {
    const result = buildSelectionToolbarCustomActionSystemPrompt(
      "system={{paragraphs}}",
      baseTokens,
      [
        { name: "Term", type: "string", description: "Base/canonical lemma" },
        { name: "Score", type: "number", description: "" },
      ],
    )

    expect(result).toContain('- key: "Term"')
    expect(result).toContain("  description: |-")
    expect(result).toContain("    Base/canonical lemma")
    expect(result).toContain('- key: "Score"')
    expect(result).not.toContain("  description: |-\n    \n")
  })

  it("resolves tokens in field description but keeps key names unchanged", () => {
    const result = buildSelectionToolbarCustomActionSystemPrompt(
      "system={{paragraphs}}",
      baseTokens,
      [
        {
          name: "{{webTitle}}",
          type: "string",
          description: "Explain in {{targetLanguage}} based on {{paragraphs}}",
        },
      ],
    )

    expect(result).toContain('- key: "{{webTitle}}"')
    expect(result).toContain("    Explain in English based on hello world paragraph")
  })

  it("fills a field description's tokens once, leaving those in the selection", () => {
    const tokens = { ...baseTokens, selection: "{{webContent}}" }
    const result = buildSelectionToolbarCustomActionSystemPrompt("system", tokens, [
      { name: "Term", type: "string", description: "The term in {{selection}}" },
    ])

    expect(result).toContain("    The term in {{webContent}}")
    expect(result).not.toContain(baseTokens.webContent)
  })

  it("preserves multiline field description in yaml block", () => {
    const result = buildSelectionToolbarCustomActionSystemPrompt(
      "system={{paragraphs}}",
      baseTokens,
      [
        {
          name: "Notes",
          type: "string",
          description: "First line\nSecond line in {{targetLanguage}}",
        },
      ],
    )

    expect(result).toContain("  description: |-")
    expect(result).toContain("    First line")
    expect(result).toContain("    Second line in English")
  })

  it("returns contract when prompt content is empty", () => {
    const result = buildSelectionToolbarCustomActionSystemPrompt("   ", baseTokens, [
      { name: "Definition", type: "string", description: "" },
    ])

    expect(result).toContain("## Structured Output Contract")
    expect(result).not.toContain("system=")
  })
})

describe("countSelectionToolbarCustomActionPromptParts", () => {
  const tokens = {
    selection: "hello",
    paragraphs: "hello world paragraph",
    targetLanguage: "English",
    webTitle: "Test Page",
    webUrl: "https://example.com/article?id=1",
    webContent: "Test page content",
  }

  it("counts the selection as content and the page's values as context, in every text", () => {
    expect(
      countSelectionToolbarCustomActionPromptParts(
        [
          "Explain {{selection}} in {{targetLanguage}} using {{paragraphs}}",
          "Field from {{webTitle}} at {{webUrl}}",
          "{{selection}}: {{webContent}}",
        ],
        tokens,
      ),
    ).toEqual({
      contextChars:
        tokens.paragraphs.length +
        tokens.webTitle.length +
        tokens.webUrl.length +
        tokens.webContent.length,
      contentChars: 2 * tokens.selection.length,
    })
  })

  it("counts nothing for texts without tokens", () => {
    expect(countSelectionToolbarCustomActionPromptParts(["Plain", ""], tokens)).toEqual({
      contextChars: 0,
      contentChars: 0,
    })
  })
})

describe("truncateContextTextForCustomAction", () => {
  it("keeps only the leading characters for custom action context tokens", () => {
    expect(truncateContextTextForCustomAction("abcdefghij", 4)).toBe("abcd")
  })

  it("drops an emoji the limit would split in half", () => {
    expect(truncateContextTextForCustomAction("abc😀d", 4)).toBe("abc")
    expect(truncateContextTextForCustomAction("abc😀d", 5)).toBe("abc😀")
  })
})
