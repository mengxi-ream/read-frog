import type { Config } from "@/types/config/config"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  DEFAULT_BATCH_TRANSLATE_PROMPT,
  DEFAULT_SENTINEL_TRANSLATE_PROMPT,
  DEFAULT_TRANSLATE_PROMPT_ID,
  isNoTranslationSentinel,
  NO_TRANSLATION_SENTINEL,
  NUMBERED_BATCH_TRANSLATE_PROMPT,
  PRECISION_REWRITE_TRANSLATE_PROMPT_ID,
} from "@/utils/constants/prompt"
import { HTML_ATTRIBUTE_MARKER } from "@/utils/host/translate/html-attribute-markers"
import { getSubtitlesTranslatePrompt } from "../subtitles"
import { getTranslatePromptFromConfig } from "../translate"

vi.mock("@/utils/config/storage", () => ({
  getLocalConfig: vi.fn<(...args: any[]) => any>(),
}))

let mockGetLocalConfig: any

const defaultTranslatePromptConfig: Pick<Config["pageTranslation"], "customPromptsConfig"> = {
  customPromptsConfig: {
    promptId: DEFAULT_TRANSLATE_PROMPT_ID,
    patterns: [],
  },
}

describe("translate prompt tokens", () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    mockGetLocalConfig = vi.mocked((await import("@/utils/config/storage")).getLocalConfig)
  })

  it("replaces new translate prompt tokens from config", () => {
    const config: Pick<Config["pageTranslation"], "customPromptsConfig"> = {
      customPromptsConfig: {
        promptId: "custom-prompt",
        patterns: [
          {
            id: "custom-prompt",
            name: "Custom",
            systemPrompt:
              "Target {{targetLanguage}} | Title {{webTitle}} | Description {{webDescription}} | Content {{webContent}} | Summary {{webSummary}}",
            prompt:
              "Translate {{input}} for {{targetLanguage}} with {{webTitle}} / {{webDescription}} / {{webContent}} / {{webSummary}}",
          },
        ],
      },
    }

    const result = getTranslatePromptFromConfig(config, "English", "Hola", {
      context: {
        webTitle: "Article Title",
        webDescription: "Article Description",
        webContent: "Article Content",
        webSummary: "Article Summary",
      },
    })

    expect(result.systemPrompt).toBe(
      "Target English | Title Article Title | Description Article Description | Content Article Content | Summary Article Summary",
    )
    expect(result.prompt).toBe(
      "Translate Hola for English with Article Title / Article Description / Article Content / Article Summary",
    )
  })

  it("does not replace legacy translate prompt tokens at runtime", () => {
    const config: Pick<Config["pageTranslation"], "customPromptsConfig"> = {
      customPromptsConfig: {
        promptId: "legacy-prompt",
        patterns: [
          {
            id: "legacy-prompt",
            name: "Legacy",
            systemPrompt: "Legacy {{targetLang}} {{title}} {{summary}}",
            prompt: "Translate {{input}} to {{targetLang}}",
          },
        ],
      },
    }

    const result = getTranslatePromptFromConfig(config, "English", "Hola", {
      context: {
        webTitle: "Article Title",
        webDescription: "Article Description",
        webSummary: "Article Summary",
      },
    })

    expect(result.systemPrompt).toBe("Legacy {{targetLang}} {{title}} {{summary}}")
    expect(result.prompt).toBe("Translate Hola to {{targetLang}}")
  })

  it("uses the product default built-in prompt", () => {
    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "Japanese", "Hello", {
      context: {
        webTitle: "Prompt test title",
        webSummary: "Prompt test summary",
      },
    })

    expect(result.systemPrompt).toContain("You are a professional Japanese native translator")
    expect(result.systemPrompt).not.toContain("{{targetLang}}")
    expect(result.systemPrompt).not.toContain("{{title}}")
    expect(result.systemPrompt).not.toContain("{{summary}}")
    expect(result.prompt).toContain("Hello")
  })

  it("uses precision-rewrite when that built-in prompt is selected", () => {
    const result = getTranslatePromptFromConfig(
      {
        customPromptsConfig: {
          promptId: PRECISION_REWRITE_TRANSLATE_PROMPT_ID,
          patterns: [],
        },
      },
      "French",
      "Hello",
      {
        context: {
          webTitle: "English-only prompt test",
          webSummary: "English-only prompt summary",
        },
      },
    )

    expect(result.systemPrompt).toContain("Elite Translator and Rewriting Expert")
    expect(result.systemPrompt).toContain("Perform these steps internally without revealing them")
    expect(result.systemPrompt).toContain("Output only the final translation")
    expect(result.systemPrompt).not.toMatch(/\p{Script=Han}/u)
    expect(result.prompt).not.toMatch(/\p{Script=Han}/u)
  })

  it("uses a selected custom prompt", () => {
    const result = getTranslatePromptFromConfig(
      {
        customPromptsConfig: {
          promptId: "mine",
          patterns: [
            {
              id: "mine",
              name: "Mine",
              systemPrompt: "My custom system prompt",
              prompt: "My custom prompt: {{input}}",
            },
          ],
        },
      },
      "English",
      "Hola",
    )

    expect(result).toEqual({
      systemPrompt: "My custom system prompt",
      prompt: "My custom prompt: Hola",
      diagnostics: {
        contextChars: 0,
        contentChars: 4,
        customPrompt: true,
        smartContext: false,
        glossaryTerms: 0,
        selectionContext: false,
      },
    })
  })

  it("falls back to the product default for an unknown prompt id", () => {
    const result = getTranslatePromptFromConfig(
      {
        customPromptsConfig: {
          promptId: "missing-prompt",
          patterns: [],
        },
      },
      "Japanese",
      "Hello",
    )

    expect(result.systemPrompt).toContain("You are a professional Japanese native translator")
    expect(result.prompt).toContain("Hello")
  })

  it("appends mandatory marker rules to the default system prompt", () => {
    const input = `<span ${HTML_ATTRIBUTE_MARKER}="0">Hello</span>`

    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "Chinese", input)

    expect(result.systemPrompt).toContain("## Protected HTML Marker Rules")
    expect(result.systemPrompt).toContain(
      `preserve every \`${HTML_ATTRIBUTE_MARKER}\` attribute occurrence and its value exactly once`,
    )
    expect(result.systemPrompt).toContain("may move within its segment")
    expect(result.prompt).toContain(input)
  })

  it("appends mandatory marker rules after a custom system prompt", () => {
    const config: Pick<Config["pageTranslation"], "customPromptsConfig"> = {
      customPromptsConfig: {
        promptId: "custom-prompt",
        patterns: [
          {
            id: "custom-prompt",
            name: "Custom",
            systemPrompt: "Custom instructions that omit marker handling.",
            prompt: "Translate {{input}} to {{targetLanguage}}.",
          },
        ],
      },
    }
    const input = `<a ${HTML_ATTRIBUTE_MARKER}="7">Read more</a>`

    const result = getTranslatePromptFromConfig(config, "Japanese", input)

    expect(result.systemPrompt).toMatch(/^Custom instructions that omit marker handling\./)
    expect(result.systemPrompt.indexOf("## Protected HTML Marker Rules")).toBeGreaterThan(
      result.systemPrompt.indexOf("Custom instructions that omit marker handling."),
    )
  })

  it("keeps marker rules segment-scoped and after batch rules", () => {
    const input = `<span ${HTML_ATTRIBUTE_MARKER}="0">First</span>\n\n%%\n\n<a ${HTML_ATTRIBUTE_MARKER}="0">Second</a>`

    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "French", input, {
      isBatch: true,
    })

    const batchRulesIndex = result.systemPrompt.indexOf("## Multi-paragraph Translation Rules")
    const markerRulesIndex = result.systemPrompt.indexOf("## Protected HTML Marker Rules")
    expect(batchRulesIndex).toBeGreaterThan(-1)
    expect(markerRulesIndex).toBeGreaterThan(batchRulesIndex)
    expect(result.systemPrompt).toContain(
      "segments are separated by a standalone %% line when present",
    )
    expect(result.systemPrompt).toContain("move a marker to another segment")
  })

  it.each([
    ["plain text", "Hello world"],
    ["unmarked HTML", '<span class="message">Hello</span>'],
    ["a marker name mentioned as text", `Explain ${HTML_ATTRIBUTE_MARKER} to me`],
    [
      "a marker-like string inside another attribute",
      `<span title='preserve ${HTML_ATTRIBUTE_MARKER}="0" exactly'>Hello</span>`,
    ],
  ])("does not append marker rules for %s", (_case, input) => {
    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "Chinese", input)

    expect(result.systemPrompt).not.toContain("## Protected HTML Marker Rules")
  })

  it("appends placeholder rules only when the input carries an inline atom token", () => {
    const withToken = getTranslatePromptFromConfig(
      defaultTranslatePromptConfig,
      "Chinese",
      "Let {{0}} be the mean.",
    )
    expect(withToken.systemPrompt).toContain("## Protected Placeholder Rules")
    expect(withToken.systemPrompt).toContain("may move within its segment")
    expect(withToken.systemPrompt).not.toMatch(/Rules[\s\S]*\{\{\d+\}\}/)

    const without = getTranslatePromptFromConfig(
      defaultTranslatePromptConfig,
      "Chinese",
      "Let x be the mean.",
    )
    expect(without.systemPrompt).not.toContain("## Protected Placeholder Rules")
    // Byte-identical to the pre-feature prompt: the LLM cache hash of every
    // paragraph without atoms must not change.
    expect(without.systemPrompt).toBe(
      getTranslatePromptFromConfig(defaultTranslatePromptConfig, "Chinese", "other").systemPrompt,
    )
  })

  it.each([
    ["the no-translation sentinel", `Prefix ${NO_TRANSLATION_SENTINEL}`],
    ["a template literal with spaces", "Use {{ count }} in the template"],
    ["a named prompt token", "Translate {{input}} please"],
    ["a single-brace literal", "Format {0} here"],
  ])("does not append placeholder rules for %s", (_case, input) => {
    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "Chinese", input)

    expect(result.systemPrompt).not.toContain("## Protected Placeholder Rules")
  })

  it("orders placeholder rules after marker and batch rules", () => {
    const input = `<span ${HTML_ATTRIBUTE_MARKER}="0">First {{0}}</span>\n\n%%\n\nSecond {{0}}`

    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "French", input, {
      isBatch: true,
    })

    const batchRulesIndex = result.systemPrompt.indexOf("## Multi-paragraph Translation Rules")
    const markerRulesIndex = result.systemPrompt.indexOf("## Protected HTML Marker Rules")
    const placeholderRulesIndex = result.systemPrompt.indexOf("## Protected Placeholder Rules")
    expect(batchRulesIndex).toBeGreaterThan(-1)
    expect(markerRulesIndex).toBeGreaterThan(batchRulesIndex)
    expect(placeholderRulesIndex).toBeGreaterThan(markerRulesIndex)
  })

  it("replaces new subtitle prompt tokens from stored config", async () => {
    mockGetLocalConfig.mockResolvedValue({
      ...DEFAULT_CONFIG,
      videoSubtitles: {
        ...DEFAULT_CONFIG.videoSubtitles,
        customPromptsConfig: {
          promptId: "subtitle-prompt",
          patterns: [
            {
              id: "subtitle-prompt",
              name: "Subtitles",
              systemPrompt:
                "Use {{targetLanguage}} with {{webTitle}}, {{webDescription}}, and {{videoSummary}}",
              prompt:
                "{{input}} => {{targetLanguage}} / {{webTitle}} / {{webDescription}} / {{videoSummary}}",
            },
          ],
        },
      },
    })

    const result = await getSubtitlesTranslatePrompt("Japanese", "Hello world", {
      context: {
        webTitle: "Video Title",
        webDescription: "Video Description",
        videoSummary: "Video Summary",
      },
    })

    expect(result.systemPrompt).toBe(
      "Use Japanese with Video Title, Video Description, and Video Summary",
    )
    expect(result.prompt).toBe(
      "Hello world => Japanese / Video Title / Video Description / Video Summary",
    )
  })

  it("falls back when subtitle prompt context is null or undefined", async () => {
    mockGetLocalConfig.mockResolvedValue(DEFAULT_CONFIG)

    const result = await getSubtitlesTranslatePrompt("Japanese", "Hello world", {
      context: {
        webTitle: null,
        webDescription: undefined,
        videoSummary: undefined,
      },
    })

    expect(result.systemPrompt).toContain("Video title: No title available")
    expect(result.systemPrompt).toContain("Video summary: No summary available")
    expect(result.systemPrompt).not.toContain("Video description:")
  })
})

describe("no-translation sentinel", () => {
  const defaultPromptsConfig: Pick<Config["pageTranslation"], "customPromptsConfig"> = {
    customPromptsConfig: { promptId: DEFAULT_TRANSLATE_PROMPT_ID, patterns: [] },
  }

  it.each(["Simplified Chinese", "English", "Japanese"])(
    "appends the sentinel rule to batch prompts with %s substituted",
    (targetLanguage) => {
      const result = getTranslatePromptFromConfig(defaultPromptsConfig, targetLanguage, "Hi", {
        isBatch: true,
      })

      expect(result.systemPrompt).toContain("Already-translated Input Rule")
      expect(result.systemPrompt).toContain(NO_TRANSLATION_SENTINEL)
      expect(result.systemPrompt).toContain(`differ from ${targetLanguage}`)
      expect(result.systemPrompt).not.toContain("{{targetLanguage}}")
    },
  )

  it("keeps the marker out of the batch format example", () => {
    const result = getTranslatePromptFromConfig(defaultPromptsConfig, "Simplified Chinese", "Hi", {
      isBatch: true,
    })

    // A marked slot in the worked example taught models a ~1-in-3 marker base
    // rate that dominated the rule and silently dropped paragraphs. Every
    // example segment must show a real translation.
    expect(result.systemPrompt).toContain("Translation B")
    expect(result.systemPrompt).not.toContain(`${NO_TRANSLATION_SENTINEL}\n\n%%`)
    expect(result.systemPrompt).not.toContain("this one is already written in")
    // Page translation keeps the %% batch block; it is part of the page cache key.
    expect(result.systemPrompt).toContain(DEFAULT_BATCH_TRANSLATE_PROMPT)
  })

  it("keeps the selected marker rule small and pins its safety boundary", () => {
    const lines = DEFAULT_SENTINEL_TRANSLATE_PROMPT.split("\n")
    expect(lines).toHaveLength(2)
    expect(lines[1]!.length).toBeLessThan(240)
    expect(DEFAULT_SENTINEL_TRANSLATE_PROMPT).toContain(
      "names, brands, handles, URLs, numbers, or code",
    )
    expect(DEFAULT_SENTINEL_TRANSLATE_PROMPT).toContain(
      "A foreign-language phrase or clause must be translated",
    )
  })

  it("appends the numbered batch rules to a custom subtitle prompt in batch mode", async () => {
    mockGetLocalConfig.mockResolvedValue({
      ...DEFAULT_CONFIG,
      videoSubtitles: {
        ...DEFAULT_CONFIG.videoSubtitles,
        customPromptsConfig: {
          promptId: "mine",
          patterns: [{ id: "mine", name: "Mine", systemPrompt: "My prompt", prompt: "{{input}}" }],
        },
      },
    })

    const result = await getSubtitlesTranslatePrompt("Japanese", "[1] Hello\n[2] world", {
      isBatch: true,
    })

    expect(result.systemPrompt).toBe(`My prompt\n\n${NUMBERED_BATCH_TRANSLATE_PROMPT}`)
    expect(result.prompt).toBe("[1] Hello\n[2] world")
  })

  it("never leaks the sentinel into subtitle batch prompts", async () => {
    mockGetLocalConfig.mockResolvedValue(DEFAULT_CONFIG)

    const result = await getSubtitlesTranslatePrompt("Japanese", "Hello world", {
      isBatch: true,
      context: { webTitle: "Video", webDescription: "Desc", videoSummary: "Sum" },
    })

    // isBatch is what appends the batch block — assert it actually arrived,
    // or the marker check below passes vacuously.
    expect(result.systemPrompt).toContain(NUMBERED_BATCH_TRANSLATE_PROMPT)
    // The subtitle pipeline has no sentinel mapping; the marker must never
    // appear in its prompts (rule or example).
    expect(result.systemPrompt).not.toContain(NO_TRANSLATION_SENTINEL)
    expect(result.systemPrompt).not.toContain("Already-translated Input Rule")
  })

  it("appends the sentinel rule after a custom system prompt in batch mode", () => {
    const config: Pick<Config["pageTranslation"], "customPromptsConfig"> = {
      customPromptsConfig: {
        promptId: "custom",
        patterns: [
          { id: "custom", name: "Custom", systemPrompt: "My prompt", prompt: "{{input}}" },
        ],
      },
    }

    const result = getTranslatePromptFromConfig(config, "English", "Hi", { isBatch: true })

    expect(result.systemPrompt).toContain("My prompt")
    expect(result.systemPrompt).toContain(NO_TRANSLATION_SENTINEL)
  })

  it("does not add the sentinel rule to non-batch prompts", () => {
    const result = getTranslatePromptFromConfig(defaultPromptsConfig, "English", "Hi")

    expect(result.systemPrompt).not.toContain(NO_TRANSLATION_SENTINEL)
  })

  it("matches only a full trimmed sentinel segment", () => {
    expect(isNoTranslationSentinel(NO_TRANSLATION_SENTINEL)).toBe(true)
    expect(isNoTranslationSentinel(`  ${NO_TRANSLATION_SENTINEL}\n`)).toBe(true)
    expect(isNoTranslationSentinel(`text ${NO_TRANSLATION_SENTINEL}`)).toBe(false)
    expect(isNoTranslationSentinel("{{NO_TRANSLATION")).toBe(false)
    expect(isNoTranslationSentinel("")).toBe(false)
  })
})

describe("translate prompt diagnostics", () => {
  const promptConfig = (systemPrompt: string, prompt: string) => ({
    customPromptsConfig: {
      promptId: "mine",
      patterns: [{ id: "mine", name: "Mine", systemPrompt, prompt }],
    },
  })
  const pageContext = {
    webTitle: "Frogs of the world",
    webDescription: "A field guide",
    webContent: "Frogs are amphibians.",
    webSummary: "A guide to frogs.",
  }

  beforeEach(async () => {
    vi.clearAllMocks()
    mockGetLocalConfig = vi.mocked((await import("@/utils/config/storage")).getLocalConfig)
  })

  it("counts the default prompt's title and summary as context and the paragraph as content", () => {
    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "French", "Hola", {
      context: pageContext,
    })

    expect(result.diagnostics).toEqual({
      contextChars: pageContext.webTitle.length + pageContext.webSummary.length,
      contentChars: 4,
      customPrompt: false,
      smartContext: true,
      glossaryTerms: 0,
      selectionContext: false,
    })
  })

  it("counts every place a custom prompt puts a value", () => {
    const result = getTranslatePromptFromConfig(
      promptConfig(
        "{{targetLanguage}}: {{webTitle}} {{webDescription}} {{webContent}} {{webSummary}}",
        "{{input}} | {{webTitle}} | {{input}}",
      ),
      "French",
      "Hola",
      { context: pageContext },
    )

    const { webTitle, webDescription, webContent, webSummary } = pageContext
    expect(result.diagnostics).toMatchObject({
      contextChars:
        2 * webTitle.length + webDescription.length + webContent.length + webSummary.length,
      contentChars: 2 * 4,
      customPrompt: true,
      smartContext: true,
    })
  })

  it("counts the stand-ins for a page's missing title and summary as instructions", () => {
    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "French", "Hola")

    expect(result.systemPrompt).toContain("No title available")
    expect(result.diagnostics).toMatchObject({
      contextChars: 0,
      contentChars: 4,
      smartContext: false,
    })
  })

  it("reports no smart context for a prompt that leaves the summary out, summary or not", () => {
    const result = getTranslatePromptFromConfig(
      promptConfig("Translate into {{targetLanguage}}.", "{{input}}"),
      "French",
      "Hola",
      { context: pageContext },
    )

    expect(result.diagnostics).toMatchObject({
      contextChars: 0,
      contentChars: 4,
      customPrompt: true,
      smartContext: false,
    })
  })

  it("counts glossary entries, whose block is instruction", () => {
    const glossaryTerms = [
      { matchKey: "frog", source: "frog", target: "grenouille", keepOriginal: false },
      { matchKey: "toad", source: "toad", target: "", keepOriginal: true },
    ]
    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "French", "frog", {
      glossaryTerms,
    })

    expect(result.systemPrompt).toContain("frog => grenouille")
    expect(result.diagnostics).toMatchObject({
      contextChars: 0,
      contentChars: 4,
      glossaryTerms: 2,
    })
  })

  it("counts a selection's passage as context", () => {
    const passage = "The frog sat on a lily pad."
    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "French", "frog", {
      selectionContext: { passage },
    })

    expect(result.systemPrompt).toContain(passage)
    expect(result.diagnostics).toMatchObject({
      contextChars: passage.length,
      contentChars: 4,
      selectionContext: true,
    })
  })

  it("keeps the counted parts within the prompt", () => {
    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "French", "Hola", {
      isBatch: true,
      context: pageContext,
    })

    expect(result.diagnostics.contextChars + result.diagnostics.contentChars).toBeLessThan(
      result.systemPrompt.length + result.prompt.length,
    )
  })

  it("counts a subtitle prompt's video title and summary as context and the cues as content", async () => {
    mockGetLocalConfig.mockResolvedValue(DEFAULT_CONFIG)
    const cues = "1. Frogs croak.\n2. Toads hop."

    const result = await getSubtitlesTranslatePrompt("French", cues, {
      isBatch: true,
      context: { webTitle: "Frog Facts", webDescription: "A video", videoSummary: "About frogs." },
      glossaryTerms: [],
    })

    expect(result.diagnostics).toEqual({
      contextChars: "Frog Facts".length + "About frogs.".length,
      contentChars: cues.length,
      customPrompt: false,
      smartContext: true,
      glossaryTerms: 0,
      selectionContext: false,
    })
  })

  it("flags a custom subtitle prompt and leaves out a summary it does not use", async () => {
    mockGetLocalConfig.mockResolvedValue({
      ...DEFAULT_CONFIG,
      videoSubtitles: {
        ...DEFAULT_CONFIG.videoSubtitles,
        customPromptsConfig: promptConfig("Subtitles for {{webTitle}}", "{{input}}")
          .customPromptsConfig,
      },
    })

    const result = await getSubtitlesTranslatePrompt("French", "Frogs croak.", {
      context: { webTitle: "Frog Facts", videoSummary: "About frogs." },
      glossaryTerms: [],
    })

    expect(result.diagnostics).toMatchObject({
      contextChars: "Frog Facts".length,
      contentChars: "Frogs croak.".length,
      customPrompt: true,
      smartContext: false,
    })
  })
})
