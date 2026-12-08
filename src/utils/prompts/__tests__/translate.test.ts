import type { Config } from "@/types/config/config"
import type { MatchedTerm } from "@/utils/glossary/types"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  BUILT_IN_PAGE_TRANSLATE_PROMPTS,
  BUILT_IN_SUBTITLE_TRANSLATE_PROMPTS,
  DEFAULT_BATCH_TRANSLATE_PROMPT,
  DEFAULT_SENTINEL_TRANSLATE_PROMPT,
  DEFAULT_TRANSLATE_PROMPT_ID,
  DEFAULT_TRANSLATE_SYSTEM_PROMPT,
  isNoTranslationSentinel,
  NO_TRANSLATION_SENTINEL,
  NUMBERED_BATCH_TRANSLATE_PROMPT,
  PRECISION_REWRITE_TRANSLATE_PROMPT_ID,
} from "@/utils/constants/prompt"
import { HTML_ATTRIBUTE_MARKER } from "@/utils/host/translate/html-attribute-markers"
import { instructionBlockText } from "../instructions"
import { getSubtitlesTranslatePrompt } from "../subtitles"
import { getTranslatePromptFromConfig, placeRequestBlocks } from "../translate"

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
      systemPromptBlocks: ["My custom system prompt"],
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

  it("puts mandatory marker rules in the user message, ahead of the text to translate", () => {
    const input = `<span ${HTML_ATTRIBUTE_MARKER}="0">Hello</span>`

    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "Chinese", input)

    expect(result.prompt).toContain("## Protected HTML Marker Rules")
    expect(result.prompt).toContain(
      `preserve every \`${HTML_ATTRIBUTE_MARKER}\` attribute occurrence and its value exactly once`,
    )
    expect(result.prompt).toContain("may move within its segment")
    expect(result.prompt.indexOf("## Protected HTML Marker Rules")).toBeLessThan(
      result.prompt.indexOf("Translate to Chinese:"),
    )
    expect(result.prompt.endsWith(input)).toBe(true)
    expect(result.systemPrompt).not.toContain("## Protected HTML Marker Rules")
  })

  it("puts mandatory marker rules last in a custom prompt's system prompt", () => {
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

    expect(result.systemPromptBlocks).toHaveLength(2)
    expect(result.systemPromptBlocks[0]).toBe("Custom instructions that omit marker handling.")
    expect(result.systemPromptBlocks[1]).toEqual({
      text: expect.stringMatching(/^## Protected HTML Marker Rules/),
      cache: false,
    })
    expect(result.prompt).toBe(`Translate ${input} to Japanese.`)
  })

  it("keeps marker rules segment-scoped and after the batch rules", () => {
    const input = `<span ${HTML_ATTRIBUTE_MARKER}="0">First</span>\n\n%%\n\n<a ${HTML_ATTRIBUTE_MARKER}="0">Second</a>`

    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "French", input, {
      isBatch: true,
    })

    expect(result.systemPrompt).toContain("## Multi-paragraph Translation Rules")
    expect(result.prompt).toContain("## Protected HTML Marker Rules")
    expect(result.prompt).toContain("segments are separated by a standalone %% line when present")
    expect(result.prompt).toContain("move a marker to another segment")
  })

  it.each([
    ["plain text", "Hello world"],
    ["unmarked HTML", '<span class="message">Hello</span>'],
    ["a marker name mentioned as text", `Explain ${HTML_ATTRIBUTE_MARKER} to me`],
    [
      "a marker-like string inside another attribute",
      `<span title='preserve ${HTML_ATTRIBUTE_MARKER}="0" exactly'>Hello</span>`,
    ],
  ])("does not add marker rules for %s", (_case, input) => {
    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "Chinese", input)

    expect(result.prompt).not.toContain("## Protected HTML Marker Rules")
    expect(result.prompt).toBe(`Translate to Chinese:\n\n\n${input}`)
  })

  it("adds placeholder rules only when the input carries an inline atom token", () => {
    const withToken = getTranslatePromptFromConfig(
      defaultTranslatePromptConfig,
      "Chinese",
      "Let {{0}} be the mean.",
    )
    expect(withToken.prompt).toContain("## Protected Placeholder Rules")
    expect(withToken.prompt).toContain("may move within its segment")
    expect(withToken.prompt.split("Translate to Chinese:")[0]).not.toMatch(/\{\{\d+\}\}/)

    const without = getTranslatePromptFromConfig(
      defaultTranslatePromptConfig,
      "Chinese",
      "Let x be the mean.",
    )
    expect(without.prompt).not.toContain("## Protected Placeholder Rules")
    // Byte-identical to the pre-feature prompt: the LLM cache hash of every
    // paragraph without atoms must not change.
    expect(without.prompt).toBe("Translate to Chinese:\n\n\nLet x be the mean.")
    // And the system prompt is the same either way, so a prompt cache reuses it.
    expect(withToken.systemPrompt).toBe(without.systemPrompt)
  })

  it.each([
    ["the no-translation sentinel", `Prefix ${NO_TRANSLATION_SENTINEL}`],
    ["a template literal with spaces", "Use {{ count }} in the template"],
    ["a named prompt token", "Translate {{input}} please"],
    ["a single-brace literal", "Format {0} here"],
  ])("does not add placeholder rules for %s", (_case, input) => {
    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "Chinese", input)

    expect(result.prompt).not.toContain("## Protected Placeholder Rules")
  })

  it("orders placeholder rules after marker rules, both ahead of the text", () => {
    const input = `<span ${HTML_ATTRIBUTE_MARKER}="0">First {{0}}</span>\n\n%%\n\nSecond {{0}}`

    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "French", input, {
      isBatch: true,
    })

    const markerRulesIndex = result.prompt.indexOf("## Protected HTML Marker Rules")
    const placeholderRulesIndex = result.prompt.indexOf("## Protected Placeholder Rules")
    expect(markerRulesIndex).toBe(0)
    expect(placeholderRulesIndex).toBeGreaterThan(markerRulesIndex)
    expect(result.prompt.indexOf("Translate to French:")).toBeGreaterThan(placeholderRulesIndex)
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

    expect(result.systemPromptBlocks).toEqual([`My prompt\n\n${NUMBERED_BATCH_TRANSLATE_PROMPT}`])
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

    expect(result.prompt).toContain("frog => grenouille")
    expect(result.systemPrompt).not.toContain("frog => grenouille")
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

    expect(result.prompt).toContain(passage)
    expect(result.systemPrompt).not.toContain(passage)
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

describe("prompt cache layout", () => {
  const pageA = { webTitle: "Frogs of the world", webSummary: "A guide to frogs." }
  const pageB = { webTitle: "HTTP caching", webSummary: "How browsers reuse responses." }
  const frogTerm = { matchKey: "frog", source: "frog", target: "grenouille", keepOriginal: false }
  const fill = (template: string, targetLanguage: string) =>
    template.replaceAll("{{targetLanguage}}", targetLanguage)

  beforeEach(async () => {
    vi.clearAllMocks()
    mockGetLocalConfig = vi.mocked((await import("@/utils/config/storage")).getLocalConfig)
  })

  it("sends the rules and batch rules first, and the page's title and summary last", () => {
    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "Japanese", "Hello", {
      isBatch: true,
      context: pageA,
    })
    const builtIn = BUILT_IN_PAGE_TRANSLATE_PROMPTS[DEFAULT_TRANSLATE_PROMPT_ID]

    expect(result.systemPromptBlocks).toEqual([
      `${fill(builtIn.rules, "Japanese")}\n\n${DEFAULT_BATCH_TRANSLATE_PROMPT}\n\n${fill(DEFAULT_SENTINEL_TRANSLATE_PROMPT, "Japanese")}`,
      "## Document Metadata for Context Awareness\nWebpage title: Frogs of the world\nWebpage summary: A guide to frogs.",
    ])
    expect(result.systemPrompt).toBe(
      result.systemPromptBlocks.map(instructionBlockText).join("\n\n"),
    )
    expect(result.prompt).toBe("Translate to Japanese:\n\n\nHello")
  })

  it("keeps the first block the same for every page and every batch into one language", () => {
    const first = (input: string, options: Parameters<typeof getTranslatePromptFromConfig>[3]) =>
      getTranslatePromptFromConfig(defaultTranslatePromptConfig, "French", input, {
        isBatch: true,
        ...options,
      }).systemPromptBlocks[0]

    const plain = first("A frog.", { context: pageA })
    expect(first("A frog.", { context: pageB })).toBe(plain)
    expect(first("A frog.", {})).toBe(plain)
    expect(first(`<a ${HTML_ATTRIBUTE_MARKER}="0">A frog</a> {{0}}`, { context: pageA })).toBe(
      plain,
    )
    expect(first("A frog.", { context: pageA, glossaryTerms: [frogTerm] })).toBe(plain)
    expect(
      getTranslatePromptFromConfig(defaultTranslatePromptConfig, "German", "A frog.", {
        isBatch: true,
        context: pageA,
      }).systemPromptBlocks[0],
    ).not.toBe(plain)
  })

  it("keeps the whole system prompt the same for every batch from one page", () => {
    const system = (input: string, glossaryTerms: MatchedTerm[] = []) =>
      getTranslatePromptFromConfig(defaultTranslatePromptConfig, "French", input, {
        isBatch: true,
        context: pageA,
        glossaryTerms,
      }).systemPrompt

    const plain = system("A frog.")
    expect(system(`<a ${HTML_ATTRIBUTE_MARKER}="0">A frog</a>`)).toBe(plain)
    expect(system("Let {{0}} be a frog.")).toBe(plain)
    expect(system("A frog.", [frogTerm])).toBe(plain)
  })

  it("puts the request's own blocks in the user message in a fixed order", () => {
    const input = `<a ${HTML_ATTRIBUTE_MARKER}="0">frog</a> {{0}}`
    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "French", input, {
      glossaryTerms: [frogTerm],
      selectionContext: { passage: "The frog sat on a lily pad." },
    })

    const order = [
      "## Protected HTML Marker Rules",
      "## Protected Placeholder Rules",
      "## Terminology Rules",
      "## Passage Rules",
      "Translate to French:",
    ].map((heading) => result.prompt.indexOf(heading))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(order[0]).toBe(0)
    expect(result.prompt.endsWith(input)).toBe(true)
  })

  it("keeps a custom system prompt whole and first, with the batch rules after it", () => {
    const result = getTranslatePromptFromConfig(
      {
        customPromptsConfig: {
          promptId: "mine",
          patterns: [
            {
              id: "mine",
              name: "Mine",
              systemPrompt: "Translate {{webTitle}} into {{targetLanguage}}. Be formal.",
              prompt: "{{input}}",
            },
          ],
        },
      },
      "French",
      "Hola",
      { isBatch: true, context: pageA },
    )

    expect(result.systemPromptBlocks).toEqual([
      `Translate Frogs of the world into French. Be formal.\n\n${DEFAULT_BATCH_TRANSLATE_PROMPT}\n\n${fill(DEFAULT_SENTINEL_TRANSLATE_PROMPT, "French")}`,
    ])
  })

  it("sends a custom system prompt with the text to translate in it without a cache mark", async () => {
    const mine = (systemPrompt: string) => ({
      customPromptsConfig: {
        promptId: "mine",
        patterns: [{ id: "mine", name: "Mine", systemPrompt, prompt: "Go." }],
      },
    })

    const withInput = getTranslatePromptFromConfig(
      mine("Translate {{input}} for {{webTitle}}."),
      "French",
      "Hola",
      { isBatch: true, context: pageA },
    )
    expect(withInput.systemPromptBlocks).toEqual([
      {
        text: `Translate Hola for Frogs of the world.\n\n${DEFAULT_BATCH_TRANSLATE_PROMPT}\n\n${fill(DEFAULT_SENTINEL_TRANSLATE_PROMPT, "French")}`,
        cache: false,
      },
    ])
    expect(withInput.systemPrompt).toBe(instructionBlockText(withInput.systemPromptBlocks[0]!))

    // Page tokens change only from page to page, so that block keeps its mark.
    const withPage = getTranslatePromptFromConfig(mine("For {{webTitle}}."), "French", "Hola", {
      context: pageA,
    })
    expect(withPage.systemPromptBlocks).toEqual(["For Frogs of the world."])

    mockGetLocalConfig.mockResolvedValue({
      ...DEFAULT_CONFIG,
      videoSubtitles: {
        ...DEFAULT_CONFIG.videoSubtitles,
        customPromptsConfig: mine("Translate {{input}}.").customPromptsConfig,
      },
    })
    const subtitle = await getSubtitlesTranslatePrompt("French", "[1] A frog", { isBatch: true })
    expect(subtitle.systemPromptBlocks[0]).toMatchObject({ cache: false })
  })

  it("keeps a custom prompt's user message to its own template, with the request's blocks after its system prompt", () => {
    const input = `<a ${HTML_ATTRIBUTE_MARKER}="0">lily pad</a> {{0}}`
    const result = getTranslatePromptFromConfig(
      {
        customPromptsConfig: {
          promptId: "mine",
          patterns: [{ id: "mine", name: "Mine", systemPrompt: "Be formal.", prompt: "{{input}}" }],
        },
      },
      "French",
      input,
      {
        glossaryTerms: [frogTerm],
        selectionContext: { passage: "The frog sat on a lily pad all afternoon." },
      },
    )

    expect(result.prompt).toBe(input)
    expect(result.systemPromptBlocks).toHaveLength(2)
    expect(result.systemPromptBlocks[0]).toBe("Be formal.")
    expect(result.systemPromptBlocks[1]).toMatchObject({ cache: false })
    const requestBlock = instructionBlockText(result.systemPromptBlocks[1]!)
    const order = [
      "## Protected HTML Marker Rules",
      "## Protected Placeholder Rules",
      "## Terminology Rules",
      "## Passage Rules",
    ].map((heading) => requestBlock.indexOf(heading))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(order[0]).toBe(0)
    expect(requestBlock).toMatch(/Passage:\nThe frog sat on a lily pad all afternoon\.$/)
  })

  it("gives a custom prompt with an empty system prompt the request's blocks as its instructions", () => {
    const config = {
      customPromptsConfig: {
        promptId: "blank",
        patterns: [{ id: "blank", name: "Blank", systemPrompt: "", prompt: "{{input}}" }],
      },
    }

    const withPassage = getTranslatePromptFromConfig(config, "French", "lily pad", {
      selectionContext: { passage: "The frog sat on a lily pad." },
    })
    expect(withPassage.systemPromptBlocks).toHaveLength(1)
    expect(withPassage.systemPrompt).toMatch(/^## Passage Rules/)
    expect(withPassage.prompt).toBe("lily pad")

    const withGlossary = getTranslatePromptFromConfig(config, "French", "A frog.", {
      glossaryTerms: [frogTerm],
    })
    expect(withGlossary.systemPrompt).toMatch(/^## Terminology Rules/)
    expect(withGlossary.prompt).toBe("A frog.")
  })

  it("puts the glossary after a custom subtitle prompt's system prompt", async () => {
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

    const result = await getSubtitlesTranslatePrompt("French", "[1] A frog", {
      isBatch: true,
      glossaryTerms: [frogTerm],
    })

    expect(result.systemPromptBlocks).toHaveLength(2)
    expect(result.systemPromptBlocks[0]).toBe(`My prompt\n\n${NUMBERED_BATCH_TRANSLATE_PROMPT}`)
    expect(result.systemPromptBlocks[1]).toEqual({
      text: expect.stringMatching(/^## Terminology Rules/),
      cache: false,
    })
    expect(result.prompt).toBe("[1] A frog")
  })

  it("lays out precision-rewrite like the default prompt", () => {
    const result = getTranslatePromptFromConfig(
      { customPromptsConfig: { promptId: PRECISION_REWRITE_TRANSLATE_PROMPT_ID, patterns: [] } },
      "French",
      "Hello",
      { isBatch: true, context: pageA },
    )

    expect(result.systemPromptBlocks).toHaveLength(2)
    expect(result.systemPromptBlocks[0]).toMatch(/^# Role: Elite Translator/)
    expect(result.systemPromptBlocks[0]).toContain(DEFAULT_BATCH_TRANSLATE_PROMPT)
    expect(result.systemPromptBlocks[1]).toMatch(/^## Document Metadata for Context Awareness/)
  })

  it("shows each built-in prompt's system prompt as its rules, then its metadata", () => {
    for (const prompt of [
      ...Object.values(BUILT_IN_PAGE_TRANSLATE_PROMPTS),
      ...Object.values(BUILT_IN_SUBTITLE_TRANSLATE_PROMPTS),
    ]) {
      expect(prompt.systemPrompt).toBe(`${prompt.rules}\n\n${prompt.metadata}`)
    }
    expect(BUILT_IN_PAGE_TRANSLATE_PROMPTS[DEFAULT_TRANSLATE_PROMPT_ID].systemPrompt).toBe(
      DEFAULT_TRANSLATE_SYSTEM_PROMPT,
    )
  })

  it("sends subtitle batches as the rules and numbered rules, then the video's metadata", async () => {
    mockGetLocalConfig.mockResolvedValue(DEFAULT_CONFIG)

    const result = await getSubtitlesTranslatePrompt("French", "[1]\nA frog", {
      isBatch: true,
      context: { webTitle: "Frog Facts", videoSummary: "About frogs." },
      glossaryTerms: [frogTerm],
    })
    const builtIn = BUILT_IN_SUBTITLE_TRANSLATE_PROMPTS[DEFAULT_TRANSLATE_PROMPT_ID]

    expect(result.systemPromptBlocks).toEqual([
      `${fill(builtIn.rules, "French")}\n\n${NUMBERED_BATCH_TRANSLATE_PROMPT}`,
      "## Video Metadata for Context Awareness\nVideo title: Frog Facts\nVideo summary: About frogs.",
    ])
    expect(result.prompt).toMatch(/^## Terminology Rules/)
    expect(result.prompt.endsWith("Translate to French:\n\n\n[1]\nA frog")).toBe(true)
  })
})

describe("placeRequestBlocks", () => {
  const builtIn = { builtIn: true }
  const custom = { builtIn: false }

  it("leaves the prompt byte-identical when there are no blocks", () => {
    for (const template of [builtIn, custom]) {
      expect(placeRequestBlocks(template, ["Rules"], "Translate: x", [null, null])).toEqual({
        systemPromptBlocks: ["Rules"],
        systemPrompt: "Rules",
        prompt: "Translate: x",
      })
    }
  })

  it("puts a built-in prompt's blocks first in the user message, in order, each after an empty line", () => {
    expect(placeRequestBlocks(builtIn, ["Rules"], "Translate: x", ["A", null, "B"])).toEqual({
      systemPromptBlocks: ["Rules"],
      systemPrompt: "Rules",
      prompt: "A\n\nB\n\nTranslate: x",
    })
  })

  it("puts a custom prompt's blocks last in the system prompt, as one block with no cache mark", () => {
    expect(placeRequestBlocks(custom, ["Mine"], "x", ["A", null, "B"])).toEqual({
      systemPromptBlocks: ["Mine", { text: "A\n\nB", cache: false }],
      systemPrompt: "Mine\n\nA\n\nB",
      prompt: "x",
    })
  })
})
