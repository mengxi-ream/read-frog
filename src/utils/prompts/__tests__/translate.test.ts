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

  it("puts mandatory marker rules last in the system prompt, out of the user message", () => {
    const input = `<span ${HTML_ATTRIBUTE_MARKER}="0">Hello</span>`

    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "Chinese", input)

    const markerRules = instructionBlockText(result.systemPromptBlocks.at(-1)!)
    expect(markerRules).toMatch(/^## Protected HTML Marker Rules/)
    expect(markerRules).toContain(
      `preserve every \`${HTML_ATTRIBUTE_MARKER}\` attribute occurrence and its value exactly once`,
    )
    expect(markerRules).toContain("may move within its segment")
    expect(result.prompt).toBe(`Translate to Chinese:\n\n\n${input}`)
  })

  // With the marker rules in the user message, a model made only to translate
  // took them for text: on a batch it returned them and the "Translate to …:"
  // line, translated, ahead of the first paragraph. With them in the system
  // prompt it left that line alone.
  it("keeps a batch's user message to the text when its paragraphs carry markers (#2794)", () => {
    const input = [
      `Hide the section, by <a ${HTML_ATTRIBUTE_MARKER}="0">@tom</a> in <a ${HTML_ATTRIBUTE_MARKER}="1">#7759</a>`,
      `Align the API, by <a ${HTML_ATTRIBUTE_MARKER}="0">@dani</a> in <a ${HTML_ATTRIBUTE_MARKER}="1">#7810</a>`,
    ].join("\n\n%%\n\n")
    const options = { isBatch: true, context: { webTitle: "Releases", webSummary: "Notes." } }

    const marked = getTranslatePromptFromConfig(
      defaultTranslatePromptConfig,
      "Simplified Chinese",
      input,
      options,
    )
    const plain = getTranslatePromptFromConfig(
      defaultTranslatePromptConfig,
      "Simplified Chinese",
      "Hide the section\n\n%%\n\nAlign the API",
      options,
    )

    expect(marked.prompt).toBe(`Translate to Simplified Chinese:\n\n\n${input}`)
    expect(marked.systemPromptBlocks).toEqual([
      ...plain.systemPromptBlocks,
      { text: expect.stringMatching(/^## Protected HTML Marker Rules/), cache: false },
    ])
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
    expect(result.systemPrompt.indexOf("## Protected HTML Marker Rules")).toBeGreaterThan(
      result.systemPrompt.indexOf("## Multi-paragraph Translation Rules"),
    )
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
  ])("does not add marker rules for %s", (_case, input) => {
    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "Chinese", input)

    expect(result.systemPrompt).not.toContain("## Protected HTML Marker Rules")
    expect(result.prompt).toBe(`Translate to Chinese:\n\n\n${input}`)
  })

  it("adds placeholder rules only when the input carries an inline atom token", () => {
    const withToken = getTranslatePromptFromConfig(
      defaultTranslatePromptConfig,
      "Chinese",
      "Let {{0}} be the mean.",
    )
    const placeholderRules = instructionBlockText(withToken.systemPromptBlocks.at(-1)!)
    expect(placeholderRules).toMatch(/^## Protected Placeholder Rules/)
    expect(placeholderRules).toContain("may move within its segment")
    expect(placeholderRules).not.toMatch(/\{\{\d+\}\}/)

    const without = getTranslatePromptFromConfig(
      defaultTranslatePromptConfig,
      "Chinese",
      "Let x be the mean.",
    )
    expect(without.systemPrompt).not.toContain("## Protected Placeholder Rules")
    // Byte-identical to the pre-feature prompt: the LLM cache hash of every
    // paragraph without atoms must not change.
    expect(without.prompt).toBe("Translate to Chinese:\n\n\nLet x be the mean.")
    // And the system prompt starts the same either way, so a prompt cache reuses it.
    expect(withToken.systemPromptBlocks.slice(0, -1)).toEqual(without.systemPromptBlocks)
  })

  it.each([
    ["the no-translation sentinel", `Prefix ${NO_TRANSLATION_SENTINEL}`],
    ["a template literal with spaces", "Use {{ count }} in the template"],
    ["a named prompt token", "Translate {{input}} please"],
    ["a single-brace literal", "Format {0} here"],
  ])("does not add placeholder rules for %s", (_case, input) => {
    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "Chinese", input)

    expect(result.systemPrompt).not.toContain("## Protected Placeholder Rules")
  })

  it("orders placeholder rules after marker rules, in one block", () => {
    const input = `<span ${HTML_ATTRIBUTE_MARKER}="0">First {{0}}</span>\n\n%%\n\nSecond {{0}}`

    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "French", input, {
      isBatch: true,
    })

    const requestBlock = instructionBlockText(result.systemPromptBlocks.at(-1)!)
    const markerRulesIndex = requestBlock.indexOf("## Protected HTML Marker Rules")
    const placeholderRulesIndex = requestBlock.indexOf("## Protected Placeholder Rules")
    expect(markerRulesIndex).toBe(0)
    expect(placeholderRulesIndex).toBeGreaterThan(markerRulesIndex)
    expect(result.prompt).toBe(`Translate to French:\n\n\n${input}`)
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

describe("page text that holds prompt tokens (Featurebase #4434)", () => {
  // Shortened from the paragraph the report translated (#2803's description),
  // with a last sentence added so every page token is in it. The tests rely on
  // those added tokens, so keep them if this is ever matched to the original.
  const paragraph =
    "A card's page. In the panel, a card names the page as its page {{webTitle}} and {{webUrl}}, in the Translation card's prompt as in an AI action's. {{webContent}} is what the Chat message the selection is in says. Also {{webSummary}}, {{webDescription}}, {{targetLanguage}} and {{input}}."
  const pageContext = {
    webTitle: "feat(side-panel): show the selection toolbar · Pull Request #2803",
    webDescription: "A pull request",
    webContent: "The whole page: the PR template's checklist and the entire description.",
    webSummary: "A PR that shows the selection toolbar in the side panel.",
  }

  beforeEach(async () => {
    vi.clearAllMocks()
    mockGetLocalConfig = vi.mocked((await import("@/utils/config/storage")).getLocalConfig)
  })

  it("sends a paragraph's tokens to the model as text, and the page's text nowhere", () => {
    const result = getTranslatePromptFromConfig(
      defaultTranslatePromptConfig,
      "Simplified Chinese",
      paragraph,
      { isBatch: true, context: pageContext },
    )

    expect(result.prompt).toBe(`Translate to Simplified Chinese:\n\n\n${paragraph}`)
    expect(result.systemPrompt).toContain(`Webpage title: ${pageContext.webTitle}`)
    expect(`${result.systemPrompt}\n${result.prompt}`).not.toContain(pageContext.webContent)
    expect(result.diagnostics).toMatchObject({
      contentChars: paragraph.length,
      contextChars: pageContext.webTitle.length + pageContext.webSummary.length,
    })
  })

  it("fills a custom prompt's tokens and leaves the ones in the text and the page's values alone", () => {
    const context = {
      webTitle: "Docs for {{webContent}} and {{input}}",
      webDescription: "Mentions {{webSummary}}",
      webContent: "Explains {{webTitle}} and {{targetLanguage}}",
      webSummary: "Sums up {{webDescription}}",
    }
    const result = getTranslatePromptFromConfig(
      {
        customPromptsConfig: {
          promptId: "mine",
          patterns: [
            {
              id: "mine",
              name: "Mine",
              systemPrompt:
                "{{targetLanguage}} | {{webTitle}} | {{webDescription}} | {{webContent}} | {{webSummary}}",
              prompt: "{{input}} => {{targetLanguage}}",
            },
          ],
        },
      },
      "French",
      paragraph,
      { context },
    )

    expect(result.systemPrompt).toBe(
      `French | ${context.webTitle} | ${context.webDescription} | ${context.webContent} | ${context.webSummary}`,
    )
    expect(result.prompt).toBe(`${paragraph} => French`)
  })

  it("sends a subtitle cue's tokens to the model as text", async () => {
    mockGetLocalConfig.mockResolvedValue(DEFAULT_CONFIG)
    const cue = "Type {{webTitle}}, {{videoSummary}} or {{webDescription}} into the prompt."

    const result = await getSubtitlesTranslatePrompt("Japanese", cue, {
      context: {
        webTitle: "Prompt variables explained",
        webDescription: "A tutorial",
        videoSummary: "How prompt variables work.",
      },
    })

    expect(result.prompt).toBe(`Translate to Japanese:\n\n\n${cue}`)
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

    expect(result.systemPrompt).toContain("frog => grenouille")
    expect(result.prompt).not.toContain("frog => grenouille")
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
    expect(result.prompt).not.toContain(passage)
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

  it("keeps the cached blocks the same for every batch from one page", () => {
    const blocks = (input: string, glossaryTerms: MatchedTerm[] = []) =>
      getTranslatePromptFromConfig(defaultTranslatePromptConfig, "French", input, {
        isBatch: true,
        context: pageA,
        glossaryTerms,
      }).systemPromptBlocks

    const plain = blocks("A frog.")
    expect(plain).toHaveLength(2)
    for (const withRequestBlock of [
      blocks(`<a ${HTML_ATTRIBUTE_MARKER}="0">A frog</a>`),
      blocks("Let {{0}} be a frog."),
      blocks("A frog.", [frogTerm]),
    ]) {
      expect(withRequestBlock.slice(0, 2)).toEqual(plain)
      expect(withRequestBlock).toHaveLength(3)
      expect(withRequestBlock[2]).toMatchObject({ cache: false })
    }
  })

  it("puts the request's own blocks last in the system prompt in a fixed order", () => {
    const input = `<a ${HTML_ATTRIBUTE_MARKER}="0">frog</a> {{0}}`
    const result = getTranslatePromptFromConfig(defaultTranslatePromptConfig, "French", input, {
      glossaryTerms: [frogTerm],
      selectionContext: { passage: "The frog sat on a lily pad." },
    })

    expect(result.prompt).toBe(`Translate to French:\n\n\n${input}`)
    const requestBlock = result.systemPromptBlocks.at(-1)!
    expect(requestBlock).toMatchObject({ cache: false })
    const order = [
      "## Protected HTML Marker Rules",
      "## Protected Placeholder Rules",
      "## Terminology Rules",
      "## Passage Rules",
    ].map((heading) => instructionBlockText(requestBlock).indexOf(heading))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(order[0]).toBe(0)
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
      { text: expect.stringMatching(/^## Terminology Rules/), cache: false },
    ])
    expect(result.prompt).toBe("Translate to French:\n\n\n[1]\nA frog")
  })
})

describe("placeRequestBlocks", () => {
  it("leaves the prompt byte-identical when there are no blocks", () => {
    expect(placeRequestBlocks(["Rules"], "Translate: x", [null, null])).toEqual({
      systemPromptBlocks: ["Rules"],
      systemPrompt: "Rules",
      prompt: "Translate: x",
    })
  })

  it("puts the blocks last in the system prompt, as one block with no cache mark", () => {
    expect(placeRequestBlocks(["Rules", "Page"], "Translate: x", ["A", null, "B"])).toEqual({
      systemPromptBlocks: ["Rules", "Page", { text: "A\n\nB", cache: false }],
      systemPrompt: "Rules\n\nPage\n\nA\n\nB",
      prompt: "Translate: x",
    })
  })
})
