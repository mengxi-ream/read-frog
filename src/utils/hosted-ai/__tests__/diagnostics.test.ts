import type { BuiltInAiPromptDiagnostics } from "../diagnostics"
import type { TranslatePromptDiagnostics } from "@/utils/prompts/translate"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import {
  ANALYTICS_ENABLED_STORAGE_KEY,
  DEFAULT_ANALYTICS_ENABLED,
} from "@/utils/constants/analytics"
import { buildHostedAiDiagnostics, getTranslationDiagnostics } from "../diagnostics"

const PAGE_DIAGNOSTICS: BuiltInAiPromptDiagnostics = {
  contextChars: 40,
  contentChars: 120,
  meta: {
    v: 1,
    task: "translate",
    segments: 3,
    smartContext: true,
    customPrompt: false,
    glossaryTerms: 2,
  },
}

function setAnalyticsEnabled(enabled: boolean) {
  return fakeBrowser.storage.local.set({ [ANALYTICS_ENABLED_STORAGE_KEY]: enabled })
}

describe("buildHostedAiDiagnostics", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    vi.restoreAllMocks()
  })

  it("adds the version, and counts the rest of the trimmed strings sent as instructions", async () => {
    await setAnalyticsEnabled(true)
    const instructions = `  ${"i".repeat(500)}\n`
    const prompt = `${"p".repeat(160)}\n\n`

    await expect(
      buildHostedAiDiagnostics("pageTranslation", {
        instructions,
        prompt,
        diagnostics: PAGE_DIAGNOSTICS,
      }),
    ).resolves.toEqual({
      clientVersion: "1.0.0",
      instructionChars: 500 + 160 - 40 - 120,
      contextChars: 40,
      contentChars: 120,
      meta: PAGE_DIAGNOSTICS.meta,
    })
  })

  it("sends nothing while Analytics is off", async () => {
    await setAnalyticsEnabled(false)

    await expect(
      buildHostedAiDiagnostics("pageTranslation", {
        instructions: "Translate",
        prompt: "Hello",
        diagnostics: PAGE_DIAGNOSTICS,
      }),
    ).resolves.toBeUndefined()
  })

  it("follows the default Analytics setting when the user never changed it", async () => {
    const diagnostics = await buildHostedAiDiagnostics("pageTranslation", {
      instructions: "i".repeat(500),
      prompt: "p".repeat(160),
      diagnostics: PAGE_DIAGNOSTICS,
    })

    expect(diagnostics !== undefined).toBe(DEFAULT_ANALYTICS_ENABLED)
  })

  it("sends nothing when the setting cannot be read", async () => {
    vi.spyOn(fakeBrowser.storage.local, "get").mockRejectedValue(new Error("storage is gone"))

    await expect(
      buildHostedAiDiagnostics("pageTranslation", {
        instructions: "Translate",
        prompt: "Hello",
        diagnostics: PAGE_DIAGNOSTICS,
      }),
    ).resolves.toBeUndefined()
  })

  it("sends nothing for a request that brought none", async () => {
    await setAnalyticsEnabled(true)

    await expect(
      buildHostedAiDiagnostics("pageTranslation", { instructions: "Translate", prompt: "Hello" }),
    ).resolves.toBeUndefined()
  })

  it("never counts the instructions below zero", async () => {
    await setAnalyticsEnabled(true)

    const diagnostics = await buildHostedAiDiagnostics("languageDetection", {
      instructions: "Detect",
      prompt: "Hi",
      diagnostics: { contextChars: 0, contentChars: 20, meta: { v: 1 } },
    })

    expect(diagnostics).toMatchObject({ instructionChars: 0, contentChars: 20 })
  })

  it("sends only the fields the route's feature shape knows", async () => {
    await setAnalyticsEnabled(true)

    const diagnostics = await buildHostedAiDiagnostics("inputTranslation", {
      instructions: "i".repeat(500),
      prompt: "p".repeat(160),
      diagnostics: PAGE_DIAGNOSTICS,
    })

    expect(diagnostics?.meta).toEqual({
      v: 1,
      task: "translate",
      smartContext: true,
      customPrompt: false,
      glossaryTerms: 2,
    })
  })

  it.each([
    ["a meta the feature's shape refuses", { ...PAGE_DIAGNOSTICS, meta: { v: 2 } }],
    [
      "a task the feature does not have",
      { ...PAGE_DIAGNOSTICS, meta: { v: 1, task: "segmentation" } },
    ],
    ["a negative count", { ...PAGE_DIAGNOSTICS, contextChars: -1 }],
    ["a fractional count", { ...PAGE_DIAGNOSTICS, contentChars: 1.5 }],
    ["a count that is not a number", { ...PAGE_DIAGNOSTICS, contextChars: Number.NaN }],
  ])("sends nothing for %s, rather than part of it", async (_case, diagnostics) => {
    await setAnalyticsEnabled(true)

    await expect(
      buildHostedAiDiagnostics("pageTranslation", {
        instructions: "i".repeat(500),
        prompt: "p".repeat(160),
        diagnostics: diagnostics as BuiltInAiPromptDiagnostics,
      }),
    ).resolves.toBeUndefined()
  })

  it("sends nothing for a feature no client calls", async () => {
    await setAnalyticsEnabled(true)

    await expect(
      buildHostedAiDiagnostics("pdfTranslation", {
        instructions: "Translate",
        prompt: "Hello",
        diagnostics: { contextChars: 0, contentChars: 5, meta: { v: 1 } },
      }),
    ).resolves.toBeUndefined()
  })
})

describe("getTranslationDiagnostics", () => {
  const prompt: TranslatePromptDiagnostics = {
    contextChars: 30,
    contentChars: 90,
    customPrompt: true,
    smartContext: false,
    glossaryTerms: 1,
    selectionContext: true,
  }
  const settings = { smartContext: false, customPrompt: true, glossaryTerms: 1 }

  it.each([
    ["pageTranslation", { v: 1, task: "translate", segments: 4, ...settings }],
    ["selectionTranslation", { v: 1, task: "translate", ...settings, selectionContext: true }],
    ["inputTranslation", { v: 1, task: "translate", ...settings }],
    ["videoSubtitles", { v: 1, task: "translate", cues: 4, ...settings }],
  ] as const)("describes a %s call in that feature's shape", (route, meta) => {
    expect(getTranslationDiagnostics(route, prompt, 4)).toEqual({
      contextChars: 30,
      contentChars: 90,
      meta,
    })
  })

  it.each(["videoSubtitlesSegmentation", "languageDetection"] as const)(
    "describes nothing for %s, which runs no translate prompt",
    (route) => {
      expect(getTranslationDiagnostics(route, prompt, 1)).toBeUndefined()
    },
  )

  it("describes nothing when the prompt reported nothing", () => {
    expect(getTranslationDiagnostics("pageTranslation", undefined, 1)).toBeUndefined()
  })
})
