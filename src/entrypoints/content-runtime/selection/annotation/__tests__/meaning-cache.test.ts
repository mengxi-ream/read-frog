import type { SelectionToolbarTranslateRequestSlice } from "../../selection-toolbar/atoms"
import type { LookedUpMeaning } from "@/utils/annotate"
import type { ResolvedProviderRef } from "@/utils/providers/provider-registry"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { TEST_HOSTED_AI_MODELS } from "@/utils/hosted-ai/__tests__/test-models"
import { storeHostedAiModels } from "@/utils/hosted-ai/models"
import { sendMessage } from "@/utils/message"

vi.mock("@/utils/message", () => ({ sendMessage: vi.fn<(...args: any[]) => Promise<unknown>>() }))

/** The background's, which outlives the page. */
const kept = new Map<string, string>()

/** The module as a page that was just opened has it. */
async function openPage() {
  vi.resetModules()
  return await import("../meaning-cache")
}

const marked = {
  text: "suit",
  paragraph: "He sued. The suit was dropped.",
  sentence: { before: "The ", after: " was dropped." },
}
const builtInAi = (id: string) =>
  ({ kind: "system", id, model: "claude-haiku-5-5" }) as ResolvedProviderRef as never
const request: SelectionToolbarTranslateRequestSlice & { provider: ResolvedProviderRef } = {
  language: DEFAULT_CONFIG.language,
  enableAIContentAware: true,
  glossaryEnabled: false,
  customPromptsConfig: DEFAULT_CONFIG.pageTranslation.customPromptsConfig,
  provider: builtInAi("read-frog"),
}

beforeEach(() => {
  kept.clear()
  vi.mocked(sendMessage).mockImplementation((async (type: string, data: any) => {
    if (type === "getCachedTranslation") return kept.get(data.hash) ?? null
    if (type === "cacheTranslation") kept.set(data.hash, data.translation)
    return undefined
  }) as never)
})

describe("a meaning", () => {
  it("is loaded once, for whoever asks while it is on its way and for the next visit", async () => {
    const page = await openPage()
    const load = vi.fn<() => Promise<LookedUpMeaning>>().mockResolvedValue({ meaning: "诉讼" })
    expect(await page.getKnownMeaning("k")).toBeNull()
    expect(
      await Promise.all([page.loadMeaningOnce("k", load), page.loadMeaningOnce("k", load)]),
    ).toEqual([{ meaning: "诉讼" }, { meaning: "诉讼" }])
    expect(load).toHaveBeenCalledOnce()

    const nextVisit = await openPage()
    expect(await nextVisit.getKnownMeaning("k")).toEqual({ meaning: "诉讼" })
  })

  it("that didn't come is not kept, so that it can be asked for again", async () => {
    const page = await openPage()
    const refused = { meaning: null, needsSignIn: true }
    const loading = page.loadMeaningOnce("k", async () => refused)
    // Who asks meanwhile hears why, too.
    expect(await page.getKnownMeaning("k")).toEqual(refused)
    expect(await loading).toEqual(refused)
    expect(kept.size).toBe(0)
    expect(await page.getKnownMeaning("k")).toBeNull()
    expect(await page.loadMeaningOnce("k", async () => ({ meaning: "诉讼" }))).toEqual({
      meaning: "诉讼",
    })
  })

  it("is another one in another language that the reader's own prompt doesn't name", async () => {
    const { getMeaningKey } = await openPage()
    const keyIn = (targetCode: "ja" | "ko") =>
      getMeaningKey(
        { ...marked, text: "He sued. The suit was dropped before the trial began" },
        {
          ...request,
          language: { ...request.language, targetCode },
          customPromptsConfig: {
            promptId: "p",
            patterns: [{ id: "p", name: "Mine", systemPrompt: "Be brief", prompt: "{{input}}" }],
          },
        },
        undefined,
      )
    expect(await keyIn("ja")).not.toBe(await keyIn("ko"))
  })

  it("is another one once the model answers otherwise", async () => {
    const { getMeaningKey } = await openPage()
    const keyAt = async (modelRevision: string) => {
      await storeHostedAiModels([{ ...TEST_HOSTED_AI_MODELS[0], modelRevision }])
      return await getMeaningKey(marked, request, undefined)
    }
    expect(await keyAt("1")).not.toBe(await keyAt("2"))
  })

  it("is another one in another sentence, language, prompt or with another provider", async () => {
    const { getMeaningKey } = await openPage()
    const keys = await Promise.all([
      getMeaningKey(marked, request, "none"),
      getMeaningKey(
        { ...marked, sentence: { before: "A ", after: " of armour." } },
        request,
        "none",
      ),
      getMeaningKey({ ...marked, paragraph: "The suit fits." }, request, "none"),
      getMeaningKey(marked, request, "high"),
      getMeaningKey(
        marked,
        { ...request, language: { ...request.language, targetCode: "ja" } },
        "none",
      ),
      getMeaningKey(marked, { ...request, provider: builtInAi("other") }, "none"),
      getMeaningKey(
        marked,
        {
          ...request,
          customPromptsConfig: {
            promptId: "p",
            patterns: [{ id: "p", name: "Mine", systemPrompt: "Be brief", prompt: "{{input}}" }],
          },
        },
        "none",
      ),
    ])
    expect(new Set(keys).size).toBe(keys.length)
    expect(await getMeaningKey({ ...marked }, { ...request }, "none")).toBe(keys[0])
  })
})
