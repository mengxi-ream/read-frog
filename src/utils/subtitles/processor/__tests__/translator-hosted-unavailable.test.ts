import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"

const getLocalConfigMock = vi.fn<(...args: any[]) => any>()
const sendMessageMock = vi.fn<(...args: any[]) => any>()
const serializeProviderRefMock = vi.fn<(...args: any[]) => any>()
const toastAddMock = vi.fn<(...args: any[]) => any>()

vi.mock("@/utils/config/storage", () => ({
  getLocalConfig: getLocalConfigMock,
}))

vi.mock("@/utils/message", () => ({
  sendMessage: sendMessageMock,
}))

vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: (...args: unknown[]) => toastAddMock(...args) },
}))

// Only the network-touching resolve is replaced; the error class and the cache
// identity helper must stay real, since the assertions are about them.
vi.mock("@/utils/providers/provider-ref", async () => {
  const actual = await vi.importActual<any>("@/utils/providers/provider-ref")
  return { ...actual, serializeProviderRef: serializeProviderRefMock }
})

const { HostedAiProviderUnavailableError } = await import("@/utils/providers/provider-ref")
const { getBuiltInAiRefusalKind } = await import("@/utils/hosted-ai/refusal")

const BUILT_IN_PROVIDER = {
  kind: "system" as const,
  id: "read-frog-ai:gpt-6-luna" as const,
  name: "GPT-6 Luna",
  model: "gpt-6-luna",
}

describe("subtitles provider ref resolution under a hosted denial", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getLocalConfigMock.mockResolvedValue({
      ...DEFAULT_CONFIG,
      videoSubtitles: {
        ...DEFAULT_CONFIG.videoSubtitles,
        providerId: "read-frog-ai:gpt-6-luna",
      },
    })
  })

  it("tells the user why, and throws rather than passing the cues as translated", async () => {
    const denial = new HostedAiProviderUnavailableError(
      BUILT_IN_PROVIDER,
      "GPT-6 Luna can't run right now. Try Claude Haiku 5.5 instead.",
    )
    serializeProviderRefMock.mockRejectedValue(denial)
    const { translateSubtitles } = await import("../translator")

    const fragments = [
      { text: "hello", start: 0, end: 1_000 },
      { text: "world", start: 1_000, end: 2_000 },
    ]
    const translating = translateSubtitles(fragments, { videoTitle: "V" } as never)

    // Blank lines would count as translated, and nothing but a reload would ask for them
    // again once the model is back: the coordinator holds them to retry instead.
    await expect(translating).rejects.toBe(denial)
    expect(sendMessageMock).not.toHaveBeenCalled()
    expect(toastAddMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: "error", title: denial.message }),
    )
  })

  it("raises one toast for a whole run, not one per cue batch", async () => {
    serializeProviderRefMock.mockRejectedValue(
      new HostedAiProviderUnavailableError(BUILT_IN_PROVIDER, "Weekly credit used up"),
    )
    const { translateSubtitles } = await import("../translator")

    // The coordinator re-resolves per batch, so a per-call toast would stack
    // one per five cues for the length of the video.
    for (let batch = 0; batch < 3; batch++) {
      await translateSubtitles([{ text: "x", start: batch, end: batch + 1 }], {
        videoTitle: "V",
      } as never).catch(() => {})
    }

    const ids = toastAddMock.mock.calls.map((call) => (call[0] as { id?: string }).id)
    expect(ids).toHaveLength(3)
    expect(new Set(ids).size).toBe(1)
    expect(ids[0]).toBeTruthy()
  })

  // The config schema does not check the reference: a provider deleted or turned off here,
  // or on a synced device, is found where it is used.
  it.each([
    [
      "gone",
      { providerId: "does-not-exist" },
      DEFAULT_CONFIG.providersConfig,
      "options.selectionToolbar.errors.providerUnavailable",
    ],
    [
      "turned off",
      { providerId: "google-translate-default" },
      DEFAULT_CONFIG.providersConfig.map((provider) =>
        provider.id === "google-translate-default" ? { ...provider, enabled: false } : provider,
      ),
      "options.selectionToolbar.errors.providerDisabled",
    ],
  ])(
    "asks for a new provider when it is %s, and throws rather than blanking the cues",
    async (_, videoSubtitles, providersConfig, title) => {
      getLocalConfigMock.mockResolvedValue({
        ...DEFAULT_CONFIG,
        providersConfig,
        videoSubtitles: { ...DEFAULT_CONFIG.videoSubtitles, ...videoSubtitles },
      })
      const { SubtitlesProviderNeedsReselectError, translateSubtitles } =
        await import("../translator")

      const translating = translateSubtitles([{ text: "hello", start: 0, end: 1 }], {
        videoTitle: "V",
      } as never)

      // Blank lines would count as translated, and choosing another provider would not
      // bring them back: the coordinator holds them until the provider changes.
      await expect(translating).rejects.toBeInstanceOf(SubtitlesProviderNeedsReselectError)
      await expect(translating).rejects.toThrow(title)
      expect(sendMessageMock).not.toHaveBeenCalled()
      expect(toastAddMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "provider-needs-reselect",
          title,
          description: "configReference.reselectProvider",
        }),
      )
    },
  )
})

describe("subtitles when Built-in AI refuses a guest or a spent pool", () => {
  const BUILT_IN_REF = { kind: "system", id: BUILT_IN_PROVIDER.id, model: "gpt-6-luna" }

  beforeEach(() => {
    vi.clearAllMocks()
    getLocalConfigMock.mockResolvedValue({
      ...DEFAULT_CONFIG,
      pageTranslation: { ...DEFAULT_CONFIG.pageTranslation, enableAIContentAware: true },
      glossary: { ...DEFAULT_CONFIG.glossary, enabled: false },
      videoSubtitles: {
        ...DEFAULT_CONFIG.videoSubtitles,
        providerId: "read-frog-ai:gpt-6-luna",
      },
    })
  })

  it.each([
    ["a guest", "authentication_required", "logIn"],
    ["a spent pool", "quota_exhausted", "upgrade"],
  ] as const)(
    "throws the status check's refusal of %s instead of blanking the cues",
    async (_, reason, kind) => {
      const refusal = new HostedAiProviderUnavailableError(
        BUILT_IN_PROVIDER,
        "Weekly credit used up",
        undefined,
        reason,
      )
      serializeProviderRefMock.mockRejectedValue(refusal)
      const { translateSubtitles } = await import("../translator")

      const translating = translateSubtitles([{ text: "hello", start: 0, end: 1_000 }], {
        videoTitle: "V",
      } as never)

      // The coordinator asks to log in or upgrade, and keeps the cues to translate again.
      await expect(translating).rejects.toBe(refusal)
      expect(getBuiltInAiRefusalKind(refusal)).toBe(kind)
      expect(toastAddMock).not.toHaveBeenCalled()
      expect(sendMessageMock).not.toHaveBeenCalled()
    },
  )

  it("throws a batch the server refused a cue of mid-run, keeping the code to classify", async () => {
    serializeProviderRefMock.mockResolvedValue(BUILT_IN_REF)
    sendMessageMock.mockImplementation(async (type: string, data: { text: string }) => {
      if (type !== "enqueueSubtitlesTranslateRequest") return undefined
      if (data.text === "world") {
        throw Object.assign(new Error("Built-in AI quota used up"), {
          code: "HOSTED_AI_QUOTA_EXHAUSTED",
        })
      }
      return `t:${data.text}`
    })
    const { translateSubtitles } = await import("../translator")

    const error = await translateSubtitles(
      [
        { text: "hello", start: 0, end: 1_000 },
        { text: "world", start: 1_000, end: 2_000 },
      ],
      { videoTitle: "V", subtitlesTextContent: "hello world" },
    ).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(Error)
    expect(getBuiltInAiRefusalKind(error)).toBe("upgrade")
    // Built-in AI is Read Frog's own: its message is not put under a provider's name.
    expect((error as Error).message).toBe("Built-in AI quota used up")
  })

  it("keeps Built-in AI's own words for a status, where a provider's would get ours", async () => {
    serializeProviderRefMock.mockResolvedValue(BUILT_IN_REF)
    // A busy model, as the background relays it: a 429 with its own message.
    const busy = Object.assign(
      new Error(
        "GPT-6 Luna is busy right now. Try again in a moment, or switch to Claude Haiku 5.5.",
      ),
      { statusCode: 429, kind: "rate-limit", isRetryable: true },
    )
    sendMessageMock.mockImplementation(async (type: string) => {
      if (type === "enqueueSubtitlesTranslateRequest") throw busy
      return undefined
    })
    const { translateSubtitles } = await import("../translator")

    const error = await translateSubtitles([{ text: "hello", start: 0, end: 1_000 }], {
      videoTitle: "V",
      subtitlesTextContent: "hello",
    }).catch((caught: unknown) => caught)

    expect((error as Error).message).toBe(busy.message)
  })

  it("keeps a refused summary to the toast: only line translation asks", async () => {
    const refusal = new HostedAiProviderUnavailableError(
      BUILT_IN_PROVIDER,
      "Weekly credit used up",
      { label: "Upgrade", url: "https://readfrog.app/pricing" },
      "quota_exhausted",
    )
    serializeProviderRefMock.mockRejectedValue(refusal)
    const { fetchSubtitlesSummary } = await import("../translator")

    const summary = await fetchSubtitlesSummary({
      videoTitle: "V",
      subtitlesTextContent: "hello world",
    })

    expect(summary).toBeNull()
    expect(sendMessageMock).not.toHaveBeenCalled()
    expect(toastAddMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: "error", title: "Weekly credit used up" }),
    )
  })
})
