import type {
  BackgroundStructuredObjectStreamSnapshot,
  BackgroundTextStreamSnapshot,
} from "@/types/background-stream"
import {
  DEFAULT_PROVIDER_CONFIG,
  ProviderSetupError,
  sanitizeHostedAiModels,
} from "@read-frog/providers"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { env } from "@/env"
import { testHostedAiModels } from "@/utils/hosted-ai/__tests__/test-models"
import { defaultRequestRetryPolicy, isOutputLengthLimitError } from "@/utils/request/retry-policy"

const streamTextMock = vi.fn<(...args: any[]) => any>()
const outputObjectMock = vi.fn<(...args: any[]) => any>((params: Record<string, unknown>) => params)
const getModelByIdMock = vi.fn<(...args: any[]) => any>()
const getLanguageModelForConfigMock = vi.fn<(...args: any[]) => any>()
const hostedStreamTextMock = vi.fn<(...args: any[]) => any>()
const hostedSelectionStreamTextMock = vi.fn<(...args: any[]) => any>()
const hostedStreamStructuredObjectMock = vi.fn<(...args: any[]) => any>()
const hostedNoteSuggestionStreamMock = vi.fn<(...args: any[]) => any>()
const parsePartialJsonMock = vi.fn<(...args: any[]) => any>(async (text: string | undefined) => {
  if (!text) {
    return { state: "undefined-input", value: undefined }
  }

  try {
    return { state: "successful-parse", value: JSON.parse(text) }
  } catch {
    try {
      return { state: "repaired-parse", value: JSON.parse(`${text}}`) }
    } catch {
      return { state: "failed-parse", value: undefined }
    }
  }
})

class MockNoOutputGeneratedError extends Error {
  static isInstance(error: unknown): error is MockNoOutputGeneratedError {
    return error instanceof MockNoOutputGeneratedError
  }
}

vi.mock("ai", () => ({
  streamText: streamTextMock,
  parsePartialJson: parsePartialJsonMock,
  NoOutputGeneratedError: MockNoOutputGeneratedError,
  Output: {
    object: outputObjectMock,
  },
}))

vi.mock("@/utils/providers/model", () => ({
  getModelById: getModelByIdMock,
}))

const mayBeSignedInMock = vi.fn<() => Promise<boolean>>(async () => true)
vi.mock("@/utils/auth/api-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/auth/api-session")>()),
  mayBeSignedIn: mayBeSignedInMock,
}))

vi.mock("@read-frog/providers/ai-sdk", () => ({
  getLanguageModelForConfig: getLanguageModelForConfigMock,
}))

vi.mock("@/utils/orpc/background-client", () => ({
  backgroundOrpcClient: {
    hostedAi: {
      translate: {
        streamText: hostedStreamTextMock,
      },
      selectionTranslation: {
        streamText: hostedSelectionStreamTextMock,
      },
      customAction: {
        streamStructuredObject: hostedStreamStructuredObjectMock,
      },
      noteSuggestion: {
        streamStructuredObject: hostedNoteSuggestionStreamMock,
      },
    },
  },
}))

function createMockPort(name: string) {
  let messageListener: ((message: unknown) => void | Promise<void>) | undefined
  let disconnectListener: (() => void) | undefined

  const postMessage = vi.fn<(...args: any[]) => any>()
  const disconnect = vi.fn<(...args: any[]) => any>()

  const port = {
    name,
    postMessage,
    disconnect,
    onMessage: {
      addListener: vi.fn<(...args: any[]) => any>(
        (listener: (message: unknown) => void | Promise<void>) => {
          messageListener = listener
        },
      ),
      removeListener: vi.fn<(...args: any[]) => any>(
        (listener: (message: unknown) => void | Promise<void>) => {
          if (messageListener === listener) {
            messageListener = undefined
          }
        },
      ),
    },
    onDisconnect: {
      addListener: vi.fn<(...args: any[]) => any>((listener: () => void) => {
        disconnectListener = listener
      }),
      removeListener: vi.fn<(...args: any[]) => any>((listener: () => void) => {
        if (disconnectListener === listener) {
          disconnectListener = undefined
        }
      }),
    },
  }

  return {
    port,
    postMessage,
    disconnect,
    async emitMessage(message: unknown) {
      if (!messageListener) {
        throw new Error("Port message listener is not registered")
      }
      await messageListener(message)
    },
    emitDisconnect() {
      disconnectListener?.()
    },
  }
}

/** The model list as the background keeps it after a status fetch. */
async function storeTestModels() {
  const { storeHostedAiModels } = await import("@/utils/hosted-ai/models")
  await storeHostedAiModels(sanitizeHostedAiModels(testHostedAiModels())!)
}

/** The level the user picked for one use of a model in the API provider settings. */
async function storeReasoningChoice(modelId: string, use: string, level: string) {
  await fakeBrowser.storage.local.set({
    config: { builtInAi: { models: { [modelId]: { reasoning: { [use]: level } } } } },
  })
}

const RETRY_CONTEXT = {
  retryCount: 0,
  maxRetries: 2,
  baseRetryDelayMs: 1_000,
  now: Date.now(),
  rateLimitRetryCount: 0,
  consecutiveRateLimits: 0,
}

describe("background-stream", () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    fakeBrowser.reset()
  })

  it.each([undefined, null, "", "unknownFeature", "toString"])(
    "rejects an invalid hosted feature (%s) at the stream port before calling a provider",
    async (hostedFeature) => {
      const { handleStreamTextPort } = await import("../background-stream")
      const mockPort = createMockPort("stream-text")
      handleStreamTextPort(mockPort.port as never)
      await mockPort.emitMessage({
        type: "start",
        streamRequestId: "invalid-hosted-route",
        payload: {
          providerKind: "system",
          providerId: "read-frog-ai:gpt-6-luna",
          hostedFeature,
          instructions: "Translate",
          prompt: "Hello",
        },
      })
      expect(mockPort.postMessage).toHaveBeenCalledWith({
        type: "error",
        streamRequestId: "invalid-hosted-route",
        error: { message: "Invalid stream start payload" },
      })
      expect(hostedStreamTextMock).not.toHaveBeenCalled()
      expect(getModelByIdMock).not.toHaveBeenCalled()
      expect(streamTextMock).not.toHaveBeenCalled()
    },
  )

  it("rejects a built-in provider disguised as a local stream", async () => {
    const { handleStreamTextPort } = await import("../background-stream")
    const mockPort = createMockPort("stream-text")
    handleStreamTextPort(mockPort.port as never)
    await mockPort.emitMessage({
      type: "start",
      streamRequestId: "wrong-provider-kind",
      payload: { providerKind: "local", providerId: "read-frog-ai:gpt-6-luna", prompt: "Hello" },
    })
    expect(mockPort.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: "error" }))
    expect(hostedStreamTextMock).not.toHaveBeenCalled()
    expect(getModelByIdMock).not.toHaveBeenCalled()
  })

  it("streams structured object output from background", async () => {
    getModelByIdMock.mockResolvedValue("mock-model")
    streamTextMock.mockReturnValue({
      stream: (async function* () {
        yield { type: "text-delta", text: '{"score":97' }
        yield { type: "text-delta", text: ',"summary":"Strong argument structure"}' }
        yield { type: "finish", finishReason: "stop" }
      })(),
      get output() {
        throw new Error("structured stream should not consume output separately")
      },
      get partialOutputStream() {
        throw new Error("structured stream should not consume partialOutputStream separately")
      },
    })

    const chunkSnapshots: BackgroundStructuredObjectStreamSnapshot[] = []
    const { runStructuredObjectStreamInBackground } = await import("../background-stream")
    const result = await runStructuredObjectStreamInBackground(
      {
        providerId: "openai-default",
        prompt: "Analyze selection",
        outputSchema: [
          { name: "score", type: "number" },
          { name: "summary", type: "string" },
        ],
      },
      {
        onChunk: (snapshot) => {
          chunkSnapshots.push(snapshot)
        },
      },
    )

    expect(getModelByIdMock).toHaveBeenCalledWith("openai-default")
    expect(streamTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "mock-model",
        prompt: "Analyze selection",
      }),
    )
    expect(result).toEqual({
      output: {
        score: 97,
        summary: "Strong argument structure",
      },
      thinking: {
        status: "complete",
        text: "",
      },
    })
    expect(chunkSnapshots).toEqual([
      {
        output: { score: 97 },
        thinking: {
          status: "complete",
          text: "",
        },
      },
      {
        output: { score: 97, summary: "Strong argument structure" },
        thinking: {
          status: "complete",
          text: "",
        },
      },
    ])

    const schemaArg = outputObjectMock.mock.calls[0]![0].schema as {
      safeParse: (value: unknown) => { success: boolean }
    }
    expect(
      schemaArg.safeParse({
        score: 99,
        summary: "text",
      }).success,
    ).toBe(true)
    expect(
      schemaArg.safeParse({
        score: null,
        summary: null,
      }).success,
    ).toBe(true)
    expect(
      schemaArg.safeParse({
        score: "99",
        summary: "text",
      }).success,
    ).toBe(false)
  })

  it("streams hosted structured object output from background", async () => {
    await storeTestModels()
    hostedStreamStructuredObjectMock.mockResolvedValue(
      (async function* () {
        yield { type: "start" }
        yield { type: "text-delta", id: "text-1", text: '{"score":97' }
        yield { type: "start-step", request: {}, warnings: [] }
        yield { type: "reasoning-start", id: "reasoning-1" }
        yield { type: "reasoning-delta", id: "reasoning-1", text: "checking context" }
        yield { type: "reasoning-end", id: "reasoning-1" }
        yield { type: "text-delta", id: "text-1", text: ',"summary":"Strong argument structure"}' }
        yield { type: "finish", finishReason: "stop" }
      })(),
    )

    const chunkSnapshots: BackgroundStructuredObjectStreamSnapshot[] = []
    const { runStructuredObjectStreamInBackground } = await import("../background-stream")
    const result = await runStructuredObjectStreamInBackground(
      {
        providerId: "read-frog-ai:gpt-6.2-sol",
        requestId: "123e4567-e89b-42d3-a456-426614174000",
        instructions: "Return structured data",
        prompt: "Analyze selection",
        outputSchema: [
          { name: "score", type: "number" },
          { name: "summary", type: "string" },
        ],
      },
      {
        onChunk: (snapshot) => {
          chunkSnapshots.push(snapshot)
        },
      },
    )

    expect(getModelByIdMock).not.toHaveBeenCalled()
    expect(hostedStreamStructuredObjectMock).toHaveBeenCalledWith(
      {
        instructions: "Return structured data",
        prompt: "Analyze selection",
        outputSchema: [
          { name: "score", type: "number" },
          { name: "summary", type: "string" },
        ],
        temperature: undefined,
        model: "gpt-6.2-sol",
        modelTier: "advance",
        // No level picked yet, so Sol's default: the level the settings show.
        reasoning: "low",
        requestId: "123e4567-e89b-42d3-a456-426614174000",
      },
      { signal: undefined },
    )
    expect(result).toEqual({
      output: {
        score: 97,
        summary: "Strong argument structure",
      },
      thinking: {
        status: "complete",
        text: "checking context",
      },
    })
    expect(chunkSnapshots.at(-1)).toEqual(result)
  })

  describe("an AI action on Built-in AI for a reader without a session", () => {
    beforeEach(() => {
      mayBeSignedInMock.mockReset()
      mayBeSignedInMock.mockResolvedValue(false)
    })

    const ownAction = {
      providerId: "read-frog-ai:gpt-6-luna",
      instructions: "Return structured data",
      prompt: "Analyze selection",
      outputSchema: [{ name: "score", type: "number" as const }],
    }

    function answer() {
      return (async function* () {
        yield { type: "text-delta", id: "text-1", text: '{"score":97}' }
        yield { type: "finish", finishReason: "stop" }
      })()
    }

    it("asks to log in for one of the reader's own, without a request", async () => {
      const { BackgroundStreamError, runStructuredObjectStreamInBackground } =
        await import("../background-stream")

      const caught = await runStructuredObjectStreamInBackground({
        ...ownAction,
        builtInAction: false,
      }).catch((error: unknown) => error)

      expect(caught).toBeInstanceOf(BackgroundStreamError)
      expect(caught).toMatchObject({
        code: "UNAUTHORIZED",
        message: "hostedAi.availability.ownActionsLogInRequired",
        action: { label: "account.login" },
      })
      expect(hostedStreamStructuredObjectMock).not.toHaveBeenCalled()
    })

    it("runs a built-in one", async () => {
      hostedStreamStructuredObjectMock.mockResolvedValue(answer())
      const { runStructuredObjectStreamInBackground } = await import("../background-stream")

      await expect(
        runStructuredObjectStreamInBackground({ ...ownAction, builtInAction: true }),
      ).resolves.toMatchObject({ output: { score: 97 } })
    })

    it("leaves one of the reader's own to the server while a session cookie may be there", async () => {
      mayBeSignedInMock.mockResolvedValue(true)
      hostedStreamStructuredObjectMock.mockResolvedValue(answer())
      const { runStructuredObjectStreamInBackground } = await import("../background-stream")

      await expect(
        runStructuredObjectStreamInBackground({ ...ownAction, builtInAction: false }),
      ).resolves.toMatchObject({ output: { score: 97 } })
    })
  })

  it("surfaces guest hosted rate limit errors with the sign-in message", async () => {
    hostedStreamStructuredObjectMock.mockResolvedValue(
      (async function* () {
        yield { type: "start" }
        throw Object.assign(new Error("Too Many Requests"), {
          code: "TOO_MANY_REQUESTS",
          status: 429,
          data: { quotaScope: "guest", retryAfterMs: 42_000 },
        })
      })(),
    )

    const { runStructuredObjectStreamInBackground } = await import("../background-stream")

    let caught: unknown
    try {
      await runStructuredObjectStreamInBackground({
        providerId: "read-frog-ai:gpt-6-luna",
        instructions: "Return structured data",
        prompt: "Analyze selection",
        outputSchema: [{ name: "score", type: "number" }],
      })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(Error)
    expect((caught as Error).message).toContain("hostedAi.errors.guestRateLimited")
    expect(
      defaultRequestRetryPolicy.decide(caught, {
        retryCount: 0,
        maxRetries: 2,
        baseRetryDelayMs: 1_000,
        now: Date.now(),
        rateLimitRetryCount: 0,
        consecutiveRateLimits: 0,
      }),
    ).toEqual({ action: "pause-and-retry", pauseMs: 42_000 })
  })

  it("does not normalize billing-period quota exhaustion into short-term traffic limiting", async () => {
    hostedStreamStructuredObjectMock.mockResolvedValue(
      (async function* () {
        yield { type: "start" }
        throw Object.assign(new Error("Quota exhausted"), {
          code: "HOSTED_AI_QUOTA_EXHAUSTED",
          status: 429,
          data: { quotaScope: "guest", retryAfterMs: 42_000 },
        })
      })(),
    )

    const { runStructuredObjectStreamInBackground } = await import("../background-stream")

    let caught: unknown
    try {
      await runStructuredObjectStreamInBackground({
        providerId: "read-frog-ai:gpt-6-luna",
        requestId: "123e4567-e89b-42d3-a456-426614174001",
        instructions: "Return structured data",
        prompt: "Analyze selection",
        outputSchema: [{ name: "score", type: "number" }],
      })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(Error)
    expect((caught as Error).message).toContain("hostedAi.availability.quotaExhausted")
    expect((caught as Error & { retryAfterMs?: number }).retryAfterMs).toBeUndefined()
    expect(
      defaultRequestRetryPolicy.decide(caught, {
        retryCount: 0,
        maxRetries: 2,
        baseRetryDelayMs: 1_000,
        now: Date.now(),
        rateLimitRetryCount: 0,
        consecutiveRateLimits: 0,
      }),
    ).toEqual({ action: "fail", failQueue: true })
  })

  function mockHostedCustomActionQuotaExhausted(policyId: string) {
    hostedStreamStructuredObjectMock.mockResolvedValue(
      (async function* () {
        yield { type: "start" }
        throw Object.assign(new Error("Built-in AI credit exhausted"), {
          code: "HOSTED_AI_QUOTA_EXHAUSTED",
          status: 429,
          data: { modelTier: "normal", policyId, usedPercent: 100, resetAt: null },
        })
      })(),
    )
  }

  async function runHostedCustomActionOverPort(streamRequestId: string) {
    const { handleStreamStructuredObjectPort } = await import("../background-stream")
    const mockPort = createMockPort("stream-structured-object")
    handleStreamStructuredObjectPort(mockPort.port as never)
    await mockPort.emitMessage({
      type: "start",
      streamRequestId,
      payload: {
        providerId: "read-frog-ai:gpt-6-luna",
        requestId: "123e4567-e89b-42d3-a456-426614174021",
        instructions: "Return structured data",
        prompt: "Analyze selection",
        outputSchema: [{ name: "score", type: "number" }],
      },
    })
    return mockPort.postMessage.mock.calls
      .map((call) => call[0] as { type: string; error?: { message: string; action?: unknown } })
      .find((message) => message.type === "error")
  }

  it("sends an upgrade to pricing across the port when a plan below Ultra runs out of credit", async () => {
    mockHostedCustomActionQuotaExhausted("custom-action-user-daily-v1")

    expect(await runHostedCustomActionOverPort("req-quota-upgrade")).toEqual({
      type: "error",
      streamRequestId: "req-quota-upgrade",
      error: {
        message: "hostedAi.availability.quotaExhausted",
        action: {
          label: "action.upgrade",
          // Named after the feature that ran dry, for the website's attribution.
          url: new URL(
            "/pricing?entry=extension_quota_exhausted&feature=custom_ai_action",
            env.WXT_WEBSITE_URL,
          ).toString(),
        },
        // Classified in the background, where the hosted-AI error code still exists.
        reason: "quota_exceeded",
      },
    })
  })

  it("names the feature a hosted text request bills against in its upgrade link", async () => {
    const quotaExhausted = () =>
      Object.assign(new Error("Built-in AI credit exhausted"), {
        code: "HOSTED_AI_QUOTA_EXHAUSTED",
        status: 429,
        data: { modelTier: "normal", policyId: "pro-weekly-v2", usedPercent: 100, resetAt: null },
      })
    const { runStreamTextInBackground } = await import("../background-stream")
    const upgradeUrlFor = async (hostedFeature: "pageTranslation" | "selectionTranslation") => {
      try {
        await runStreamTextInBackground({
          providerKind: "system",
          hostedFeature,
          providerId: "read-frog-ai:gpt-6-luna",
          requestId: "123e4567-e89b-42d3-a456-426614174031",
          instructions: "Translate text",
          prompt: "Hello world",
        })
      } catch (error) {
        return new URL((error as { action: { url: string } }).action.url)
      }
      throw new Error("expected the request to be refused")
    }

    hostedStreamTextMock.mockRejectedValueOnce(quotaExhausted())
    const pageUrl = await upgradeUrlFor("pageTranslation")
    hostedSelectionStreamTextMock.mockRejectedValueOnce(quotaExhausted())
    const selectionUrl = await upgradeUrlFor("selectionTranslation")

    expect(pageUrl.searchParams.get("entry")).toBe("extension_quota_exhausted")
    expect(pageUrl.searchParams.get("feature")).toBe("page_translation")
    expect(selectionUrl.searchParams.get("feature")).toBe("selection_translation")
  })

  it("offers the AI credit pack, not an upgrade, when the Ultra pool itself runs dry", async () => {
    mockHostedCustomActionQuotaExhausted("ultra-weekly-v1")

    const errorMessage = await runHostedCustomActionOverPort("req-quota-ultra")
    expect(errorMessage?.error?.message).toBe("hostedAi.availability.quotaExhausted")
    expect(errorMessage?.error?.action).toEqual({
      label: "action.buyAiCreditPack",
      url: new URL(
        "/billing/credit-packs?pack=aiCredit&entry=extension_quota_exhausted&feature=custom_ai_action",
        env.WXT_WEBSITE_URL,
      ).toString(),
    })
  })

  it.each([
    {
      code: "HOSTED_AI_TIER_RESTRICTED",
      status: 403,
      messageKey: "hostedAi.availability.ultraRequired",
    },
    {
      code: "UNAUTHORIZED",
      status: 401,
      messageKey: "hostedAi.availability.authenticationRequired",
    },
  ])(
    "drains the backlog on $code without leaking the transport status",
    async ({ code, status, messageKey }) => {
      hostedStreamStructuredObjectMock.mockResolvedValue(
        (async function* () {
          yield { type: "start" }
          throw Object.assign(new Error("denied"), { code, status, data: {} })
        })(),
      )

      const { runStructuredObjectStreamInBackground } = await import("../background-stream")

      let caught: unknown
      try {
        await runStructuredObjectStreamInBackground({
          providerId: "read-frog-ai:gpt-6-luna",
          requestId: "123e4567-e89b-42d3-a456-426614174002",
          instructions: "Return structured data",
          prompt: "Analyze selection",
          outputSchema: [{ name: "score", type: "number" }],
        })
      } catch (error) {
        caught = error
      }

      expect(caught).toBeInstanceOf(Error)
      expect((caught as Error).message).toContain(messageKey)
      expect((caught as Error & { retryAfterMs?: number }).retryAfterMs).toBeUndefined()
      expect(
        defaultRequestRetryPolicy.decide(caught, {
          retryCount: 0,
          maxRetries: 2,
          baseRetryDelayMs: 1_000,
          now: Date.now(),
          rateLimitRetryCount: 0,
          consecutiveRateLimits: 0,
        }),
      ).toEqual({ action: "fail", failQueue: true })
    },
  )

  it.each([
    { upgradeTo: "pro", messageKey: "hostedAi.availability.proRequired" },
    { upgradeTo: "ultra", messageKey: "hostedAi.availability.ultraRequired" },
    // A server that predates `upgradeTo` only walls behind Ultra.
    { upgradeTo: undefined, messageKey: "hostedAi.availability.ultraRequired" },
  ])("names the plan a tier wall asks for ($upgradeTo)", async ({ upgradeTo, messageKey }) => {
    hostedStreamStructuredObjectMock.mockResolvedValue(
      (async function* () {
        yield { type: "start" }
        throw Object.assign(new Error("denied"), {
          code: "HOSTED_AI_TIER_RESTRICTED",
          status: 403,
          data: upgradeTo ? { modelTier: "normal", upgradeTo } : { modelTier: "normal" },
        })
      })(),
    )

    const { runStructuredObjectStreamInBackground } = await import("../background-stream")

    await expect(
      runStructuredObjectStreamInBackground({
        providerId: "read-frog-ai:gpt-6-luna",
        requestId: "123e4567-e89b-42d3-a456-426614174003",
        instructions: "Return structured data",
        prompt: "Analyze selection",
        outputSchema: [{ name: "score", type: "number" }],
      }),
    ).rejects.toThrow(messageKey)
  })

  // Denials arrive two ways and they are normalized by different code. Failing
  // to open the stream lands in each path's own `catch` around
  // `normalizeHostedAiError` — four independent call sites, so covering one
  // says nothing about the others. Failing mid-stream lands in the shared
  // `normalizeHostedPartStreamErrors`. The case above only exercises the
  // second; this covers both for the text path, which is what page
  // translation, selection translation, subtitles and input translation run
  // on. Either one coming back retryable makes the queue burn its whole
  // backoff budget on a pricing wall that never moves.
  it.each([
    {
      code: "HOSTED_AI_TIER_RESTRICTED",
      status: 403,
      messageKey: "hostedAi.availability.ultraRequired",
    },
    {
      code: "UNAUTHORIZED",
      status: 401,
      messageKey: "hostedAi.availability.authenticationRequired",
    },
  ])(
    "drains the backlog on $code from a hosted text stream",
    async ({ code, status, messageKey }) => {
      const denial = () => Object.assign(new Error("denied"), { code, status, data: {} })
      const { runStreamTextInBackground } = await import("../background-stream")

      const runAndCatch = async () => {
        let caught: unknown
        try {
          await runStreamTextInBackground({
            providerKind: "system",
            hostedFeature: "pageTranslation",
            providerId: "read-frog-ai:gpt-6-luna",
            requestId: "123e4567-e89b-42d3-a456-426614174003",
            instructions: "Translate text",
            prompt: "Hello world",
          })
        } catch (error) {
          caught = error
        }
        return caught
      }

      const expectQueueFatal = (caught: unknown) => {
        expect(caught).toBeInstanceOf(Error)
        expect((caught as Error).message).toContain(messageKey)
        // A retryAfterMs would route this into the rate-limit pause path instead.
        expect((caught as Error & { retryAfterMs?: number }).retryAfterMs).toBeUndefined()
        expect(
          defaultRequestRetryPolicy.decide(caught, {
            retryCount: 0,
            maxRetries: 2,
            baseRetryDelayMs: 1_000,
            now: Date.now(),
            rateLimitRetryCount: 0,
            consecutiveRateLimits: 0,
          }),
        ).toEqual({ action: "fail", failQueue: true })
      }

      // Refused before the stream opens — the text path's own catch.
      hostedStreamTextMock.mockRejectedValueOnce(denial())
      expectQueueFatal(await runAndCatch())

      // Refused after the first part — the shared mid-stream normalizer.
      hostedStreamTextMock.mockResolvedValueOnce(
        (async function* () {
          yield { type: "start" }
          throw denial()
        })(),
      )
      expectQueueFatal(await runAndCatch())
    },
  )

  // REA-99: the server refuses a request id it has seen before with a 409
  // CONFLICT. Each send of a queued Built-in AI request carries the same id,
  // so a retry gets the same 409 and the queue would just spend its retries,
  // unless the server says it is still answering the earlier send.
  describe("a Built-in AI request id the server has seen before", () => {
    const REQUEST_ID = "123e4567-e89b-42d3-a456-426614174004"
    const retryContext = {
      retryCount: 0,
      maxRetries: 2,
      baseRetryDelayMs: 1_000,
      now: 0,
      rateLimitRetryCount: 0,
      consecutiveRateLimits: 0,
    }
    const conflict = (data: unknown) =>
      Object.assign(new Error("Hosted AI request ID has already been used."), {
        code: "CONFLICT",
        status: 409,
        data,
      })

    // Refused before the stream opens (the text path's own catch), then after
    // the first part (the shared mid-stream normalizer).
    async function sendBothWays(error: () => Error): Promise<unknown[]> {
      const { runStreamTextInBackground } = await import("../background-stream")
      const send = () =>
        runStreamTextInBackground({
          providerKind: "system",
          hostedFeature: "pageTranslation",
          providerId: "read-frog-ai:gpt-6-luna",
          requestId: REQUEST_ID,
          instructions: "Translate text",
          prompt: "Hello world",
        }).catch((caught: unknown) => caught)

      hostedStreamTextMock.mockRejectedValueOnce(error())
      const beforeOpen = await send()
      hostedStreamTextMock.mockResolvedValueOnce(
        (async function* () {
          yield { type: "start" }
          throw error()
        })(),
      )
      const midStream = await send()
      return [beforeOpen, midStream]
    }

    it.each([
      { name: "with no data (an older server)", data: undefined },
      { name: "naming only the request id", data: { requestId: REQUEST_ID } },
      { name: "in flight with no wait", data: { reason: "in_flight" } },
      { name: "in flight, wait not a number", data: { reason: "in_flight", retryAfterMs: "3000" } },
      { name: "for another reason", data: { reason: "answered", retryAfterMs: 3_000 } },
    ])("fails the request at once on a 409 $name", async ({ data }) => {
      for (const caught of await sendBothWays(() => conflict(data))) {
        expect(defaultRequestRetryPolicy.decide(caught, retryContext)).toEqual({ action: "fail" })
        // Still the server's own error, so the request id it names shows as before.
        expect(caught).toMatchObject({
          code: "CONFLICT",
          message: "Hosted AI request ID has already been used.",
          builtInAiRequestId: REQUEST_ID,
        })
      }
    })

    it("retries under the same id after the server's wait while it is still answering", async () => {
      const data = { requestId: REQUEST_ID, reason: "in_flight", retryAfterMs: 3_000 }

      for (const caught of await sendBothWays(() => conflict(data))) {
        const decision = defaultRequestRetryPolicy.decide(caught, retryContext)
        expect(decision.action).toBe("retry")
        if (decision.action !== "retry") continue
        expect(decision.delayMs).toBeGreaterThanOrEqual(3_000)
        expect(decision.delayMs).toBeLessThanOrEqual(3_300)
        // Within the queue's retry budget, like any retry.
        expect(
          defaultRequestRetryPolicy.decide(caught, { ...retryContext, retryCount: 2 }),
        ).toEqual({ action: "fail" })
      }
    })
  })

  it("treats structured object streams without finish as protocol errors", async () => {
    getModelByIdMock.mockResolvedValue("mock-model")
    streamTextMock.mockReturnValue({
      stream: (async function* () {
        yield { type: "text-delta", text: '{"score":97}' }
      })(),
    })

    const { runStructuredObjectStreamInBackground } = await import("../background-stream")

    await expect(
      runStructuredObjectStreamInBackground({
        providerId: "openai-default",
        prompt: "Analyze selection",
        outputSchema: [{ name: "score", type: "number" }],
      }),
    ).rejects.toThrow("Invalid AI stream response.")
  })

  it("treats length-finished structured object streams as truncated output", async () => {
    getModelByIdMock.mockResolvedValue("mock-model")
    streamTextMock.mockReturnValue({
      stream: (async function* () {
        yield { type: "text-delta", text: '{"summary":"partial but parseable' }
        yield { type: "finish", finishReason: "length" }
      })(),
    })

    const { runStructuredObjectStreamInBackground } = await import("../background-stream")

    await expect(
      runStructuredObjectStreamInBackground({
        providerId: "openai-default",
        prompt: "Analyze selection",
        outputSchema: [{ name: "summary", type: "string" }],
      }),
    ).rejects.toThrow(
      "The AI output reached the length limit. Please reduce the requested output length and try again.",
    )
  })

  it("treats text streams without finish as protocol errors", async () => {
    getModelByIdMock.mockResolvedValue("mock-model")
    streamTextMock.mockReturnValue({
      stream: (async function* () {
        yield { type: "text-delta", text: "Hello" }
      })(),
    })

    const { runStreamTextInBackground } = await import("../background-stream")

    await expect(
      runStreamTextInBackground({
        providerKind: "local",
        providerId: "openai-default",
        prompt: "Say hello",
      }),
    ).rejects.toThrow("Invalid AI stream response.")
  })

  it("treats length-finished text streams as truncated output", async () => {
    getModelByIdMock.mockResolvedValue("mock-model")
    streamTextMock.mockReturnValue({
      stream: (async function* () {
        yield { type: "text-delta", text: "partial" }
        yield { type: "finish", finishReason: "length" }
      })(),
    })

    const { runStreamTextInBackground } = await import("../background-stream")

    await expect(
      runStreamTextInBackground({
        providerKind: "local",
        providerId: "openai-default",
        prompt: "Say hello",
      }),
    ).rejects.toThrow(
      "The AI output reached the length limit. Please reduce the requested output length and try again.",
    )
  })

  it("marks a Built-in AI answer cut short at the length limit as not to be sent again", async () => {
    // The server settles the request id once the truncated answer is billed, so a
    // retry under the same id could only come back as a 409.
    hostedStreamTextMock.mockResolvedValue(
      (async function* () {
        yield { type: "start" }
        yield { type: "text-delta", id: "text-1", text: "partial" }
        yield { type: "finish", finishReason: "length" }
      })(),
    )

    const { runStreamTextInBackground } = await import("../background-stream")
    const caught = await runStreamTextInBackground({
      providerKind: "system",
      providerId: "read-frog-ai:gpt-6-luna",
      hostedFeature: "pageTranslation",
      requestId: "123e4567-e89b-42d3-a456-426614174040",
      instructions: "Translate text",
      prompt: "Hello world",
    }).catch((error: unknown) => error)

    expect(caught).toMatchObject({
      code: "output_validation_failed",
      message:
        "The AI output reached the length limit. Please reduce the requested output length and try again.",
      builtInAiRequestId: "123e4567-e89b-42d3-a456-426614174040",
    })
    expect(isOutputLengthLimitError(caught)).toBe(true)
    expect(defaultRequestRetryPolicy.decide(caught, RETRY_CONTEXT)).toEqual({ action: "fail" })
  })

  it("streams text via background stream port handler", async () => {
    getModelByIdMock.mockResolvedValue("mock-model")
    streamTextMock.mockReturnValue({
      stream: (async function* () {
        yield { type: "text-delta", text: "Hello" }
        yield { type: "text-delta", text: " world" }
        yield { type: "finish", finishReason: "stop" }
      })(),
      output: Promise.resolve("Hello world"),
    })

    const { handleStreamTextPort } = await import("../background-stream")
    const mockPort = createMockPort("stream-text")

    handleStreamTextPort(mockPort.port as never)
    await mockPort.emitMessage({
      type: "start",
      streamRequestId: "req-text-1",
      payload: {
        providerKind: "local",
        providerId: "openai-default",
        instructions: "Be concise",
        prompt: "Say hello",
        reasoning: "low",
      },
    })

    expect(getModelByIdMock).toHaveBeenCalledWith("openai-default")
    expect(streamTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        instructions: "Be concise",
        reasoning: "low",
      }),
    )
    expect(mockPort.postMessage).toHaveBeenNthCalledWith(1, {
      type: "chunk",
      streamRequestId: "req-text-1",
      data: {
        output: "Hello",
        thinking: {
          status: "complete",
          text: "",
        },
      },
    })
    expect(mockPort.postMessage).toHaveBeenNthCalledWith(2, {
      type: "chunk",
      streamRequestId: "req-text-1",
      data: {
        output: "Hello world",
        thinking: {
          status: "complete",
          text: "",
        },
      },
    })
    expect(mockPort.postMessage).toHaveBeenNthCalledWith(3, {
      type: "done",
      streamRequestId: "req-text-1",
      data: {
        output: "Hello world",
        thinking: {
          status: "complete",
          text: "",
        },
      },
    })
    expect(mockPort.disconnect).toHaveBeenCalledTimes(1)
  })

  it("uses the supplied local snapshot for both the model and its generation settings", async () => {
    const providerConfig = {
      ...DEFAULT_PROVIDER_CONFIG.openai,
      temperature: 0.3,
      reasoning: "low" as const,
    }
    // Storage may now contain another model, or the provider may have been deleted.
    getModelByIdMock.mockRejectedValue(new Error("Provider deleted"))
    getLanguageModelForConfigMock.mockReturnValue("snapshot-model")
    streamTextMock.mockReturnValue({
      stream: (async function* () {
        yield { type: "text-delta", text: "Snapshot summary" }
        yield { type: "finish", finishReason: "stop" }
      })(),
    })
    const { handleStreamTextPort } = await import("../background-stream")
    const mockPort = createMockPort("stream-text")
    handleStreamTextPort(mockPort.port as never)
    await mockPort.emitMessage({
      type: "start",
      streamRequestId: "summary-snapshot",
      payload: {
        providerKind: "local",
        providerId: providerConfig.id,
        providerConfig,
        instructions: "Summarize",
        prompt: "Video contents",
        temperature: 0.9,
        reasoning: "high",
      },
    })

    expect(getModelByIdMock).not.toHaveBeenCalled()
    expect(getLanguageModelForConfigMock).toHaveBeenCalledWith(providerConfig, {
      websiteUrl: env.WXT_WEBSITE_URL,
    })
    expect(streamTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "snapshot-model",
        temperature: 0.3,
        reasoning: "low",
      }),
    )
    expect(streamTextMock.mock.calls[0]![0]).not.toHaveProperty("providerConfig")
    expect(mockPort.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "done",
        data: expect.objectContaining({ output: "Snapshot summary" }),
      }),
    )
  })

  it("ends each instruction block with a cache breakpoint on a local Claude stream", async () => {
    const providerConfig = DEFAULT_PROVIDER_CONFIG.anthropic
    getLanguageModelForConfigMock.mockReturnValue({
      provider: "anthropic.messages",
      modelId: "claude-haiku-5-5",
    })
    streamTextMock.mockReturnValue({
      stream: (async function* () {
        yield { type: "text-delta", text: "Bonjour" }
        yield { type: "finish", finishReason: "stop" }
      })(),
    })
    const { handleStreamTextPort } = await import("../background-stream")
    const mockPort = createMockPort("stream-text")
    handleStreamTextPort(mockPort.port as never)
    await mockPort.emitMessage({
      type: "start",
      streamRequestId: "claude-blocks",
      payload: {
        providerKind: "local",
        providerId: providerConfig.id,
        providerConfig,
        instructions: ["Rules", "Page"],
        prompt: "Hello",
      },
    })

    const breakpoint = { anthropic: { cacheControl: { type: "ephemeral" } } }
    expect(streamTextMock.mock.calls[0]![0].instructions).toEqual([
      { role: "system", content: "Rules", providerOptions: breakpoint },
      { role: "system", content: "\n\nPage", providerOptions: breakpoint },
    ])
  })

  it.each([
    {
      providerKind: "local",
      providerId: "other-id",
      providerConfig: DEFAULT_PROVIDER_CONFIG.openai,
    },
    {
      providerKind: "local",
      providerId: DEFAULT_PROVIDER_CONFIG["microsoft-translate"].id,
      providerConfig: DEFAULT_PROVIDER_CONFIG["microsoft-translate"],
    },
    {
      providerKind: "system",
      hostedFeature: "pageTranslation",
      providerId: "read-frog-ai:gpt-6-luna",
      providerConfig: { ...DEFAULT_PROVIDER_CONFIG.openai, id: "read-frog-ai:gpt-6-luna" },
    },
  ])("rejects invalid local snapshots before starting a stream", async (payload) => {
    const { handleStreamTextPort } = await import("../background-stream")
    const mockPort = createMockPort("stream-text")
    handleStreamTextPort(mockPort.port as never)
    await mockPort.emitMessage({ type: "start", streamRequestId: "invalid-snapshot", payload })

    expect(streamTextMock).not.toHaveBeenCalled()
    expect(mockPort.postMessage).toHaveBeenCalledWith({
      type: "error",
      streamRequestId: "invalid-snapshot",
      error: { message: "Invalid stream start payload" },
    })
  })

  it("streams hosted text output from background", async () => {
    await storeTestModels()
    hostedStreamTextMock.mockResolvedValue(
      (async function* () {
        yield { type: "start" }
        yield { type: "reasoning-start", id: "reasoning-1" }
        yield { type: "reasoning-delta", id: "reasoning-1", text: "checking language" }
        yield { type: "reasoning-end", id: "reasoning-1" }
        yield { type: "text-delta", id: "text-1", text: "Hola" }
        yield { type: "text-delta", id: "text-1", text: " mundo" }
        yield { type: "finish", finishReason: "stop" }
      })(),
    )

    const chunkSnapshots: BackgroundTextStreamSnapshot[] = []
    const { runStreamTextInBackground } = await import("../background-stream")
    const result = await runStreamTextInBackground(
      {
        providerKind: "system",
        hostedFeature: "pageTranslation",
        providerId: "read-frog-ai:gpt-6-luna",
        builtInAiReasoning: "medium",
        requestId: "123e4567-e89b-42d3-a456-426614174002",
        instructions: "Translate text",
        prompt: "Hello world",
      },
      {
        onChunk: (snapshot) => {
          chunkSnapshots.push(snapshot)
        },
      },
    )

    expect(getModelByIdMock).not.toHaveBeenCalled()
    expect(hostedStreamTextMock).toHaveBeenCalledWith(
      {
        instructions: "Translate text",
        prompt: "Hello world",
        temperature: undefined,
        model: "gpt-6-luna",
        modelTier: "normal",
        reasoning: "medium",
        requestId: "123e4567-e89b-42d3-a456-426614174002",
      },
      { signal: undefined },
    )
    // Absent hostedFeature routes to the page translation procedure.
    expect(hostedSelectionStreamTextMock).not.toHaveBeenCalled()
    expect(result).toEqual({
      output: "Hola mundo",
      thinking: {
        status: "complete",
        text: "checking language",
      },
    })
    expect(chunkSnapshots.at(-1)).toEqual(result)
  })

  it.each([
    { blocks: ["Rules", "Page"], parts: ["Rules", "Page"] },
    { blocks: ["Rules", "Page", "More", "Last"], parts: ["Rules", "Page", "More\n\nLast"] },
    { blocks: ["Mine", { text: "Terms", cache: false as const }], parts: ["Mine", "Terms"] },
    {
      blocks: [
        { text: "Mine: Hola", cache: false as const },
        { text: "Terms", cache: false as const },
      ],
      parts: ["Mine: Hola\n\nTerms"],
    },
  ])(
    "sends Built-in AI the instruction blocks as parts, at most three",
    async ({ blocks, parts }) => {
      hostedStreamTextMock.mockResolvedValue(
        (async function* () {
          yield { type: "text-delta", id: "text-1", text: "Hola" }
          yield { type: "finish", finishReason: "stop" }
        })(),
      )

      const { runStreamTextInBackground } = await import("../background-stream")
      await runStreamTextInBackground({
        providerKind: "system",
        providerId: "read-frog-ai:gpt-6-luna",
        hostedFeature: "pageTranslation",
        instructions: blocks,
        prompt: "Hello world",
      })

      expect(hostedStreamTextMock.mock.calls[0]![0]).toMatchObject({
        instructions: parts,
        prompt: "Hello world",
      })
    },
  )

  it("routes hosted text streams with an explicit pageTranslation feature to the translate procedure", async () => {
    hostedStreamTextMock.mockResolvedValue(
      (async function* () {
        yield { type: "start" }
        yield { type: "text-delta", id: "text-1", text: "Hola" }
        yield { type: "finish", finishReason: "stop" }
      })(),
    )

    const { runStreamTextInBackground } = await import("../background-stream")
    const result = await runStreamTextInBackground({
      providerKind: "system",
      providerId: "read-frog-ai:gpt-6-luna",
      hostedFeature: "pageTranslation",
      instructions: "Translate text",
      prompt: "Hello world",
    })

    expect(hostedStreamTextMock).toHaveBeenCalledTimes(1)
    expect(hostedSelectionStreamTextMock).not.toHaveBeenCalled()
    expect(getModelByIdMock).not.toHaveBeenCalled()
    expect(result.output).toBe("Hola")
  })

  it("routes hosted selectionTranslation text streams to the selectionTranslation procedure", async () => {
    hostedSelectionStreamTextMock.mockResolvedValue(
      (async function* () {
        yield { type: "start" }
        yield { type: "text-delta", id: "text-1", text: "Hola" }
        yield { type: "text-delta", id: "text-1", text: " mundo" }
        yield { type: "finish", finishReason: "stop" }
      })(),
    )

    const { runStreamTextInBackground } = await import("../background-stream")
    const result = await runStreamTextInBackground({
      providerKind: "system",
      providerId: "read-frog-ai:gpt-6-luna",
      hostedFeature: "selectionTranslation",
      requestId: "123e4567-e89b-42d3-a456-426614174003",
      instructions: "Translate text",
      prompt: "Hello world",
    })

    expect(hostedStreamTextMock).not.toHaveBeenCalled()
    // Exact wire payload: hostedFeature only selects the procedure and must
    // never ride along into the strict contract input.
    expect(hostedSelectionStreamTextMock).toHaveBeenCalledWith(
      {
        instructions: "Translate text",
        prompt: "Hello world",
        temperature: undefined,
        // Nothing stored: the tier a server without models reads, and no
        // level, so the server uses the model's default.
        model: "gpt-6-luna",
        modelTier: "normal",
        requestId: "123e4567-e89b-42d3-a456-426614174003",
      },
      { signal: undefined },
    )
    expect(getModelByIdMock).not.toHaveBeenCalled()
    expect(result).toEqual({
      output: "Hola mundo",
      thinking: { status: "complete", text: "" },
    })
  })

  it("ends the thinking phase at the first output delta when no reasoning is emitted", async () => {
    hostedStreamTextMock.mockResolvedValue(
      (async function* () {
        yield { type: "start" }
        yield { type: "text-delta", id: "text-1", text: "Hola" }
        yield { type: "text-delta", id: "text-1", text: " mundo" }
        yield { type: "finish", finishReason: "stop" }
      })(),
    )

    const chunkSnapshots: BackgroundTextStreamSnapshot[] = []
    const { runStreamTextInBackground } = await import("../background-stream")
    await runStreamTextInBackground(
      {
        providerKind: "system",
        hostedFeature: "pageTranslation",
        providerId: "read-frog-ai:gpt-6-luna",
        instructions: "Translate text",
        prompt: "Hello world",
      },
      {
        onChunk: (snapshot) => {
          chunkSnapshots.push(snapshot)
        },
      },
    )

    expect(chunkSnapshots[0]).toEqual({
      output: "Hola",
      thinking: { status: "complete", text: "" },
    })
  })

  it("reopens the thinking phase when reasoning arrives after output", async () => {
    hostedStreamTextMock.mockResolvedValue(
      (async function* () {
        yield { type: "start" }
        yield { type: "text-delta", id: "text-1", text: "Hola" }
        yield { type: "reasoning-delta", id: "reasoning-1", text: "second guess" }
        yield { type: "text-delta", id: "text-1", text: " mundo" }
        yield { type: "finish", finishReason: "stop" }
      })(),
    )

    const chunkSnapshots: BackgroundTextStreamSnapshot[] = []
    const { runStreamTextInBackground } = await import("../background-stream")
    await runStreamTextInBackground(
      {
        providerKind: "system",
        providerId: "read-frog-ai:gpt-6-luna",
        hostedFeature: "pageTranslation",
        instructions: "Translate text",
        prompt: "Hello world",
      },
      {
        onChunk: (snapshot) => {
          chunkSnapshots.push(snapshot)
        },
      },
    )

    expect(chunkSnapshots.map((snapshot) => snapshot.thinking)).toEqual([
      { status: "complete", text: "" },
      { status: "thinking", text: "second guess" },
      { status: "complete", text: "second guess" },
    ])
  })

  it("prefers stream onError root cause and posts error once", async () => {
    getModelByIdMock.mockResolvedValue("mock-model")
    const rootCause = Object.assign(new Error("Incorrect API key provided"), {
      responseBody: '{"error":{"message":"Incorrect API key provided"}}',
    })

    streamTextMock.mockImplementation(
      (options: { onError?: (event: { error: unknown }) => void }) => {
        options.onError?.({ error: rootCause })
        return {
          stream: (async function* () {})(),
          get output() {
            throw new Error("text stream should not consume output separately")
          },
        }
      },
    )

    const { handleStreamTextPort } = await import("../background-stream")
    const mockPort = createMockPort("stream-text")

    handleStreamTextPort(mockPort.port as never)
    await mockPort.emitMessage({
      type: "start",
      streamRequestId: "req-text-error",
      payload: {
        providerKind: "local",
        providerId: "openai-default",
        prompt: "Say hello",
      },
    })

    const errorMessages = mockPort.postMessage.mock.calls
      .map((call) => call[0] as { type: string; error?: unknown })
      .filter((message) => message.type === "error")

    expect(errorMessages).toHaveLength(1)
    expect(errorMessages[0]).toMatchObject({
      type: "error",
      streamRequestId: "req-text-error",
      error: {
        message: "Incorrect API key provided",
      },
    })
    expect(mockPort.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "done" }))
  })

  it("keeps outer catch as fallback for pre-stream errors", async () => {
    getModelByIdMock.mockRejectedValue(new ProviderSetupError("Model is undefined"))
    const { handleStreamTextPort } = await import("../background-stream")
    const mockPort = createMockPort("stream-text")

    handleStreamTextPort(mockPort.port as never)
    await mockPort.emitMessage({
      type: "start",
      streamRequestId: "req-text-pre-stream-error",
      payload: {
        providerKind: "local",
        providerId: "openai-default",
        prompt: "Say hello",
      },
    })

    expect(mockPort.postMessage).toHaveBeenCalledWith({
      type: "error",
      streamRequestId: "req-text-pre-stream-error",
      error: {
        message: "Model is undefined",
        reason: "precheck",
      },
    })
    expect(mockPort.disconnect).toHaveBeenCalledTimes(1)
  })

  it("treats stream port disconnect aborts as expected cancellation", async () => {
    getModelByIdMock.mockResolvedValue("mock-model")
    let streamSignal: AbortSignal | undefined

    streamTextMock.mockImplementation((options: { abortSignal?: AbortSignal }) => {
      streamSignal = options.abortSignal
      return {
        stream: {
          [Symbol.asyncIterator]() {
            return {
              async next() {
                await new Promise<void>((_resolve, reject) => {
                  options.abortSignal?.addEventListener("abort", () => {
                    reject(options.abortSignal?.reason ?? new DOMException("aborted", "AbortError"))
                  })
                })
                return { done: true, value: undefined }
              },
            }
          },
        },
        output: new Promise<string>(() => {}),
      }
    })

    // vi.resetModules() brings a fresh logger with the fresh module; capture that one.
    const logs = (await import("@/utils/logging/testing")).captureLogs()
    const { handleStreamTextPort } = await import("../background-stream")
    const mockPort = createMockPort("stream-text")

    handleStreamTextPort(mockPort.port as never)
    const startPromise = mockPort.emitMessage({
      type: "start",
      streamRequestId: "req-text-abort",
      payload: {
        providerKind: "local",
        providerId: "openai-default",
        prompt: "Say hello",
      },
    })

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(streamTextMock).toHaveBeenCalledTimes(1)

    mockPort.emitDisconnect()
    await startPromise

    expect(streamSignal?.aborted).toBe(true)
    expect(logs.filter((record) => record.level === "error")).toEqual([])
    expect(mockPort.postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({
        type: "error",
      }),
    )
  })

  it("returns error for invalid text start payload and disconnects", async () => {
    const { handleStreamTextPort } = await import("../background-stream")
    const mockPort = createMockPort("stream-text")

    handleStreamTextPort(mockPort.port as never)
    await mockPort.emitMessage({
      type: "start",
      streamRequestId: "req-text-invalid",
      payload: {
        providerKind: "local",
        providerId: "   ",
      },
    })

    expect(mockPort.postMessage).toHaveBeenCalledWith({
      type: "error",
      streamRequestId: "req-text-invalid",
      error: { message: "Invalid stream start payload" },
    })
    expect(mockPort.disconnect).toHaveBeenCalledTimes(1)
    expect(getModelByIdMock).not.toHaveBeenCalled()
  })

  it("returns error for invalid structured payload and disconnects", async () => {
    const { handleStreamStructuredObjectPort } = await import("../background-stream")

    const emptySchemaPort = createMockPort("stream-structured-object")
    handleStreamStructuredObjectPort(emptySchemaPort.port as never)
    await emptySchemaPort.emitMessage({
      type: "start",
      streamRequestId: "req-structured-empty",
      payload: {
        providerId: "openai-default",
        outputSchema: [],
      },
    })

    expect(emptySchemaPort.postMessage).toHaveBeenCalledWith({
      type: "error",
      streamRequestId: "req-structured-empty",
      error: { message: "Invalid stream start payload" },
    })
    expect(emptySchemaPort.disconnect).toHaveBeenCalledTimes(1)

    const duplicateKeyPort = createMockPort("stream-structured-object")
    handleStreamStructuredObjectPort(duplicateKeyPort.port as never)
    await duplicateKeyPort.emitMessage({
      type: "start",
      streamRequestId: "req-structured-duplicate",
      payload: {
        providerId: "openai-default",
        outputSchema: [
          { name: "score ", type: "number" },
          { name: "score", type: "string" },
        ],
      },
    })

    expect(duplicateKeyPort.postMessage).toHaveBeenCalledWith({
      type: "error",
      streamRequestId: "req-structured-duplicate",
      error: { message: "Invalid stream start payload" },
    })
    expect(duplicateKeyPort.disconnect).toHaveBeenCalledTimes(1)
  })

  it("disconnects invalid start message without streamRequestId and cannot post error", async () => {
    const { handleStreamTextPort } = await import("../background-stream")
    const mockPort = createMockPort("stream-text")

    handleStreamTextPort(mockPort.port as never)
    await mockPort.emitMessage({
      type: "start",
      payload: {
        providerKind: "local",
        providerId: "openai-default",
      },
    })

    expect(mockPort.postMessage).not.toHaveBeenCalled()
    expect(mockPort.disconnect).toHaveBeenCalledTimes(1)
  })

  it("ignores ping messages before stream starts", async () => {
    const { handleStreamTextPort } = await import("../background-stream")
    const mockPort = createMockPort("stream-text")

    handleStreamTextPort(mockPort.port as never)
    await mockPort.emitMessage({
      type: "ping",
      streamRequestId: "req-ping",
    })

    expect(mockPort.postMessage).not.toHaveBeenCalled()
    expect(mockPort.disconnect).not.toHaveBeenCalled()
  })

  it("streams note suggestions from the user's local provider", async () => {
    const envelope = {
      summaryFieldName: null,
      notes: [{ fields: [{ name: "Word", value: "ephemeral" }] }],
    }
    getModelByIdMock.mockResolvedValue("mock-model")
    streamTextMock.mockReturnValue({
      stream: (async function* () {
        yield { type: "text-delta", text: JSON.stringify(envelope) }
        yield { type: "finish", finishReason: "stop" }
      })(),
    })

    const { runNoteSuggestionStreamInBackground } = await import("../background-stream")
    const { noteSuggestionEnvelopeSchema } = await import("@/utils/note-suggestion/types")
    const result = await runNoteSuggestionStreamInBackground({
      providerId: "openai-default",
      instructions: "Suggest words",
      prompt: "Selection context",
    })

    expect(getModelByIdMock).toHaveBeenCalledWith("openai-default")
    expect(streamTextMock).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "mock-model",
        instructions: "Suggest words",
        prompt: "Selection context",
      }),
    )
    expect(outputObjectMock).toHaveBeenCalledWith({ schema: noteSuggestionEnvelopeSchema })
    expect(result).toEqual({
      output: envelope,
      thinking: { status: "complete", text: "" },
    })
    expect(hostedStreamTextMock).not.toHaveBeenCalled()
    expect(hostedStreamStructuredObjectMock).not.toHaveBeenCalled()
  })

  it("streams hosted note suggestions and adapts the contract object into the envelope", async () => {
    const hostedObject = {
      action: {
        createNewDictionaryAction: false,
        targetActionId: null,
        summaryFieldName: "definition",
      },
      notes: [
        {
          fields: [
            { name: "Word", value: "ephemeral" },
            { name: "definition", value: "lasting a very short time" },
          ],
        },
      ],
    }
    const hostedObjectJson = JSON.stringify(hostedObject)
    hostedNoteSuggestionStreamMock.mockResolvedValue(
      (async function* () {
        yield { type: "start" }
        yield { type: "text-delta", id: "text-1", text: hostedObjectJson.slice(0, 40) }
        yield { type: "text-delta", id: "text-1", text: hostedObjectJson.slice(40) }
        yield { type: "finish", finishReason: "stop" }
      })(),
    )

    await storeTestModels()
    await storeReasoningChoice("gpt-6.2-sol", "noteSuggestion", "high")

    const { runNoteSuggestionStreamInBackground } = await import("../background-stream")
    const result = await runNoteSuggestionStreamInBackground({
      providerId: "read-frog-ai:gpt-6.2-sol",
      requestId: "123e4567-e89b-42d3-a456-426614174010",
      instructions: "Suggest words",
      prompt: "Selection context",
    })

    expect(getModelByIdMock).not.toHaveBeenCalled()
    expect(streamTextMock).not.toHaveBeenCalled()
    expect(hostedStreamStructuredObjectMock).not.toHaveBeenCalled()
    expect(hostedNoteSuggestionStreamMock).toHaveBeenCalledWith(
      {
        instructions: "Suggest words",
        prompt: "Selection context",
        temperature: undefined,
        model: "gpt-6.2-sol",
        modelTier: "advance",
        reasoning: "high",
        requestId: "123e4567-e89b-42d3-a456-426614174010",
      },
      { signal: undefined },
    )
    // The contract's action.createNewDictionaryAction / action.targetActionId
    // are dropped in the envelope adaptation; only summaryFieldName survives.
    expect(result).toEqual({
      output: {
        summaryFieldName: "definition",
        notes: hostedObject.notes,
      },
      thinking: { status: "complete", text: "" },
    })
    expect(result.output).not.toHaveProperty("action")
  })

  it("sends the normal tier for a model no stored list names", async () => {
    const hostedObject = {
      action: {
        createNewDictionaryAction: false,
        targetActionId: null,
        summaryFieldName: null,
      },
      notes: [{ fields: [{ name: "Word", value: "ephemeral" }] }],
    }
    hostedNoteSuggestionStreamMock.mockResolvedValue(
      (async function* () {
        yield { type: "text-delta", id: "text-1", text: JSON.stringify(hostedObject) }
        yield { type: "finish", finishReason: "stop" }
      })(),
    )

    const { runNoteSuggestionStreamInBackground } = await import("../background-stream")
    await runNoteSuggestionStreamInBackground({
      providerId: "read-frog-ai:gpt-6-luna",
      instructions: "Suggest words",
      prompt: "Selection context",
    })

    expect(hostedNoteSuggestionStreamMock).toHaveBeenCalledWith(
      expect.objectContaining({ model: "gpt-6-luna", modelTier: "normal" }),
      { signal: undefined },
    )
  })

  it("rejects invalid hosted note suggestion input before calling the procedure", async () => {
    const { runNoteSuggestionStreamInBackground } = await import("../background-stream")

    // Missing instructions hits the shared guard for both provider kinds.
    let guardCaught: unknown
    try {
      await runNoteSuggestionStreamInBackground({
        providerId: "read-frog-ai:gpt-6-luna",
        instructions: "",
        prompt: "Selection context",
      })
    } catch (error) {
      guardCaught = error
    }
    expect(guardCaught).toBeInstanceOf(Error)
    expect((guardCaught as Error & { code?: string }).code).toBe("invalid_request")
    expect((guardCaught as Error).message).toBe("Note suggestion requires instructions and prompt")

    // Whitespace-only instructions pass the guard but fail the contract parse.
    let contractCaught: unknown
    try {
      await runNoteSuggestionStreamInBackground({
        providerId: "read-frog-ai:gpt-6-luna",
        instructions: "   ",
        prompt: "Selection context",
      })
    } catch (error) {
      contractCaught = error
    }
    expect(contractCaught).toBeInstanceOf(Error)
    expect((contractCaught as Error & { code?: string }).code).toBe("invalid_request")
    expect((contractCaught as Error).message).toBe("Invalid hosted AI request")

    expect(hostedNoteSuggestionStreamMock).not.toHaveBeenCalled()
    expect(streamTextMock).not.toHaveBeenCalled()
    expect(getModelByIdMock).not.toHaveBeenCalled()
  })

  it("normalizes hosted note suggestion quota exhaustion into an access-denied failure", async () => {
    hostedNoteSuggestionStreamMock.mockRejectedValue(
      Object.assign(new Error("Quota exhausted"), {
        code: "HOSTED_AI_QUOTA_EXHAUSTED",
        status: 429,
        data: { quotaScope: "user", retryAfterMs: 42_000 },
      }),
    )

    const { runNoteSuggestionStreamInBackground } = await import("../background-stream")

    let caught: unknown
    try {
      await runNoteSuggestionStreamInBackground({
        providerId: "read-frog-ai:gpt-6-luna",
        requestId: "123e4567-e89b-42d3-a456-426614174011",
        instructions: "Suggest words",
        prompt: "Selection context",
      })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(Error)
    expect((caught as Error).message).toContain("hostedAi.availability.quotaExhausted")
    expect((caught as Error & { retryAfterMs?: number }).retryAfterMs).toBeUndefined()
    expect(
      defaultRequestRetryPolicy.decide(caught, {
        retryCount: 0,
        maxRetries: 2,
        baseRetryDelayMs: 1_000,
        now: Date.now(),
        rateLimitRetryCount: 0,
        consecutiveRateLimits: 0,
      }),
    ).toEqual({ action: "fail", failQueue: true })
  })

  it("propagates provider resolution failures for note suggestions", async () => {
    getModelByIdMock.mockRejectedValue(new Error("Provider missing-provider not found"))

    const { runNoteSuggestionStreamInBackground } = await import("../background-stream")

    await expect(
      runNoteSuggestionStreamInBackground({
        providerId: "missing-provider",
        instructions: "Suggest words",
        prompt: "Selection context",
      }),
    ).rejects.toThrow("Provider missing-provider not found")
    expect(streamTextMock).not.toHaveBeenCalled()
  })

  describe("Built-in AI model fields", () => {
    function mockHostedText(mock: typeof hostedStreamTextMock) {
      mock.mockResolvedValue(
        (async function* () {
          yield { type: "start" }
          yield { type: "text-delta", id: "text-1", text: "fr" }
          yield { type: "finish", finishReason: "stop" }
        })(),
      )
    }

    it("never asks for a level for language detection, even with one picked", async () => {
      await storeTestModels()
      await storeReasoningChoice("gpt-6.2-sol", "languageDetection", "high")
      const hostedLanguageDetectionMock = vi.fn<(...args: any[]) => any>()
      mockHostedText(hostedLanguageDetectionMock)
      const { backgroundOrpcClient } = await import("@/utils/orpc/background-client")
      Object.assign(backgroundOrpcClient.hostedAi, {
        languageDetection: { streamText: hostedLanguageDetectionMock },
      })

      const { runStreamTextInBackground } = await import("../background-stream")
      await runStreamTextInBackground({
        providerKind: "system",
        providerId: "read-frog-ai:gpt-6.2-sol",
        hostedFeature: "languageDetection",
        builtInAiReasoning: "high",
        instructions: "Detect the language",
        prompt: "Bonjour",
      })

      const input = hostedLanguageDetectionMock.mock.calls[0]![0]
      expect(input).toMatchObject({ model: "gpt-6.2-sol", modelTier: "advance" })
      expect(input).not.toHaveProperty("reasoning")
    })

    it("asks for no level when the provider ref resolved none", async () => {
      await storeTestModels()
      await storeReasoningChoice("gpt-6-luna", "pageTranslation", "high")
      mockHostedText(hostedStreamTextMock)

      const { runStreamTextInBackground } = await import("../background-stream")
      await runStreamTextInBackground({
        providerKind: "system",
        providerId: "read-frog-ai:gpt-6-luna",
        hostedFeature: "pageTranslation",
        // What the cache entry this request fills was filed under.
        builtInAiReasoning: null,
        instructions: "Translate text",
        prompt: "Hello world",
      })

      expect(hostedStreamTextMock.mock.calls[0]![0]).not.toHaveProperty("reasoning")
    })

    it("asks for the action's default for a picked level the model does not take", async () => {
      await storeTestModels()
      // Haiku stops at high: a level picked before the list changed falls back.
      await storeReasoningChoice("claude-haiku-5-5", "action-1", "xhigh")
      hostedStreamStructuredObjectMock.mockResolvedValue(
        (async function* () {
          yield { type: "text-delta", id: "text-1", text: '{"score":1}' }
          yield { type: "finish", finishReason: "stop" }
        })(),
      )

      const { runStructuredObjectStreamInBackground } = await import("../background-stream")
      await runStructuredObjectStreamInBackground({
        providerId: "read-frog-ai:claude-haiku-5-5",
        builtInAiReasoningUse: "action-1",
        instructions: "Return structured data",
        prompt: "Analyze selection",
        outputSchema: [{ name: "score", type: "number" }],
      })

      expect(hostedStreamStructuredObjectMock.mock.calls[0]![0]).toMatchObject({
        model: "claude-haiku-5-5",
        modelTier: "normal",
        reasoning: "none",
      })
    })

    it("asks for the level picked for the AI action that runs, not another's", async () => {
      await storeTestModels()
      await fakeBrowser.storage.local.set({
        config: {
          builtInAi: {
            models: { "gpt-6-luna": { reasoning: { "action-1": "high", "action-2": "medium" } } },
          },
        },
      })
      hostedStreamStructuredObjectMock.mockImplementation(async () =>
        (async function* () {
          yield { type: "text-delta", id: "text-1", text: '{"score":1}' }
          yield { type: "finish", finishReason: "stop" }
        })(),
      )

      const { runStructuredObjectStreamInBackground } = await import("../background-stream")
      const run = (actionId?: string) =>
        runStructuredObjectStreamInBackground({
          providerId: "read-frog-ai:gpt-6-luna",
          ...(actionId && { builtInAiReasoningUse: actionId }),
          instructions: "Return structured data",
          prompt: "Analyze selection",
          outputSchema: [{ name: "score", type: "number" }],
        })
      await run("action-1")
      await run("action-3")
      await run()

      const levels = hostedStreamStructuredObjectMock.mock.calls.map(([input]) => input.reasoning)
      // Its own pick, then the default (the model's lowest level) for actions with none.
      expect(levels).toEqual(["high", "none", "none"])
    })

    it("runs the Translation Hub at the default, whatever page translation picked on the model", async () => {
      await storeTestModels()
      await storeReasoningChoice("gpt-6-luna", "pageTranslation", "high")
      mockHostedText(hostedStreamTextMock)

      const { runStreamTextInBackground } = await import("../background-stream")
      const run = (builtInAiReasoningUse?: string) =>
        runStreamTextInBackground({
          providerKind: "system",
          providerId: "read-frog-ai:gpt-6-luna",
          hostedFeature: "pageTranslation",
          ...(builtInAiReasoningUse && { builtInAiReasoningUse }),
          instructions: "Translate text",
          prompt: "Hello world",
        })
      await run("translationHub")
      mockHostedText(hostedStreamTextMock)
      await run()

      const levels = hostedStreamTextMock.mock.calls.map(([input]) => input.reasoning)
      // The Hub, then a page translation request no cache keeps.
      expect(levels).toEqual(["none", "high"])
    })

    it("runs Chat at low unless a level is picked for Chat on the model", async () => {
      await storeTestModels()
      await storeReasoningChoice("gpt-6.2-sol", "chat", "high")

      const { resolveHostedModelRequest } = await import("../background-stream")
      const levelOf = async (providerId: string) =>
        (await resolveHostedModelRequest(providerId, "chat", undefined)).fields.reasoning

      expect(await levelOf("read-frog-ai:gpt-6-luna")).toBe("low")
      expect(await levelOf("read-frog-ai:claude-haiku-5-5")).toBe("low")
      expect(await levelOf("read-frog-ai:gpt-6.2-sol")).toBe("high")
    })

    it("names the alternatives and offers to switch when the model is unavailable, never retrying", async () => {
      await storeTestModels()
      hostedStreamTextMock.mockRejectedValue(
        Object.assign(new Error("This model is unavailable right now. Try another model."), {
          code: "HOSTED_AI_MODEL_UNAVAILABLE",
          status: 403,
          data: { model: "gpt-6.2-sol", alternatives: ["gpt-6-luna", "claude-haiku-5-5"] },
        }),
      )

      const { runStreamTextInBackground } = await import("../background-stream")
      const { formatUiAlternatives } = await import("@/utils/i18n")
      const caught: unknown = await runStreamTextInBackground({
        providerKind: "system",
        providerId: "read-frog-ai:gpt-6.2-sol",
        hostedFeature: "pageTranslation",
        instructions: "Translate text",
        prompt: "Hello world",
      }).catch((error: unknown) => error)

      expect(caught).toBeInstanceOf(Error)
      expect((caught as Error).message).toBe("hostedAi.errors.modelUnavailable")
      expect(formatUiAlternatives).toHaveBeenCalledWith(["GPT-6 Luna", "Claude Haiku 5.5"])
      expect((caught as Error & { action?: unknown }).action).toEqual({
        label: "hostedAi.actions.chooseModel",
        url: expect.stringContaining(
          "options.html#/api-providers?section=provider-config&provider=read-frog-ai%3Agpt-6-luna",
        ),
      })
      expect((caught as Error & { retryAfterMs?: number }).retryAfterMs).toBeUndefined()
      expect(defaultRequestRetryPolicy.decide(caught, RETRY_CONTEXT)).toEqual({
        action: "fail",
        failQueue: true,
      })
    })

    it("logs which model a failed stream ran on", async () => {
      await storeTestModels()
      hostedStreamTextMock.mockRejectedValue(
        Object.assign(new Error("unavailable"), {
          code: "HOSTED_AI_MODEL_UNAVAILABLE",
          status: 403,
          data: { model: "gpt-6.2-sol", alternatives: ["gpt-6-luna"] },
        }),
      )
      const { captureLogs, logRecord } = await import("@/utils/logging/testing")
      const logs = captureLogs()

      const { handleStreamTextPort } = await import("../background-stream")
      const mockPort = createMockPort("stream-text")
      handleStreamTextPort(mockPort.port as never)
      await mockPort.emitMessage({
        type: "start",
        streamRequestId: "req-model-unavailable",
        payload: {
          providerKind: "system",
          providerId: "read-frog-ai:gpt-6.2-sol",
          hostedFeature: "pageTranslation",
          instructions: "Translate text",
          prompt: "Hello world",
        },
      })

      expect(logs).toContainEqual(
        logRecord("error", "Stream Function failed", { model: "gpt-6.2-sol" }),
      )
    })

    it("names the model when it is unavailable and nothing else is", async () => {
      hostedStreamTextMock.mockRejectedValue(
        Object.assign(new Error("unavailable"), {
          code: "HOSTED_AI_MODEL_UNAVAILABLE",
          status: 403,
          data: { model: "gpt-6-luna", alternatives: [] },
        }),
      )

      const { runStreamTextInBackground } = await import("../background-stream")
      const caught: unknown = await runStreamTextInBackground({
        providerKind: "system",
        providerId: "read-frog-ai:gpt-6-luna",
        hostedFeature: "pageTranslation",
        instructions: "Translate text",
        prompt: "Hello world",
      }).catch((error: unknown) => error)

      expect((caught as Error).message).toBe("hostedAi.errors.modelUnavailableNoAlternatives")
      // With nothing to switch to, the button opens the model that failed.
      expect((caught as Error & { action?: { url: string } }).action?.url).toContain(
        "provider=read-frog-ai%3Agpt-6-luna",
      )
    })

    it("waits out a busy model and mentions what could run now", async () => {
      await storeTestModels()
      hostedStreamTextMock.mockRejectedValue(
        Object.assign(new Error("Too Many Requests"), {
          code: "TOO_MANY_REQUESTS",
          status: 429,
          data: {
            quotaScope: "user",
            retryAfterMs: 8_000,
            model: "claude-sonnet-5-5",
            alternatives: ["gpt-6.2-sol"],
          },
        }),
      )

      const { runStreamTextInBackground } = await import("../background-stream")
      const { formatUiAlternatives } = await import("@/utils/i18n")
      const caught: unknown = await runStreamTextInBackground({
        providerKind: "system",
        providerId: "read-frog-ai:claude-sonnet-5-5",
        hostedFeature: "pageTranslation",
        instructions: "Translate text",
        prompt: "Hello world",
      }).catch((error: unknown) => error)

      expect((caught as Error).message).toBe("hostedAi.errors.modelBusy")
      expect(formatUiAlternatives).toHaveBeenCalledWith(["GPT-6.2 Sol"])
      expect((caught as Error & { action?: { url: string } }).action?.url).toContain(
        "provider=read-frog-ai%3Agpt-6.2-sol",
      )
      expect(defaultRequestRetryPolicy.decide(caught, RETRY_CONTEXT)).toEqual({
        action: "pause-and-retry",
        pauseMs: 8_000,
      })
    })
  })

  describe("Built-in AI request ids", () => {
    const SENT_ID = "123e4567-e89b-42d3-a456-426614174099"
    const SERVER_ID = "0b9a1c52-6f1e-4d1f-9a54-1f7e9c2d3b4a"
    const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

    function serverError(data?: unknown) {
      return Object.assign(new Error("Internal server error"), {
        code: "INTERNAL_SERVER_ERROR",
        status: 500,
        data,
      })
    }

    async function requestIdOf(error: unknown) {
      const { getBuiltInAiRequestId } = await import("@/utils/hosted-ai/request-id")
      return getBuiltInAiRequestId(error)
    }

    async function runHostedPageTranslation(requestId?: string) {
      const { runStreamTextInBackground } = await import("../background-stream")
      return runStreamTextInBackground({
        providerKind: "system",
        hostedFeature: "pageTranslation",
        providerId: "read-frog-ai:gpt-6-luna",
        ...(requestId && { requestId }),
        instructions: "Translate text",
        prompt: "Hello world",
      }).catch((error: unknown) => error)
    }

    it("sends the id the server names on an error raised mid-stream across the port", async () => {
      hostedSelectionStreamTextMock.mockResolvedValue(
        (async function* () {
          yield { type: "start" }
          yield { type: "text-delta", id: "text-1", text: "Hola" }
          throw serverError({ requestId: SERVER_ID })
        })(),
      )
      const { handleStreamTextPort } = await import("../background-stream")
      const mockPort = createMockPort("stream-text")
      handleStreamTextPort(mockPort.port as never)
      await mockPort.emitMessage({
        type: "start",
        streamRequestId: "req-mid-stream-id",
        payload: {
          providerKind: "system",
          hostedFeature: "selectionTranslation",
          providerId: "read-frog-ai:gpt-6-luna",
          requestId: SENT_ID,
          instructions: "Translate text",
          prompt: "Hello world",
        },
      })

      expect(mockPort.postMessage).toHaveBeenLastCalledWith({
        type: "error",
        streamRequestId: "req-mid-stream-id",
        error: expect.objectContaining({
          message: "Internal server error",
          builtInAiRequestId: SERVER_ID,
        }),
      })
    })

    it("falls back to the id it sent when the server names none", async () => {
      hostedStreamTextMock.mockRejectedValue(serverError({}))
      expect(await requestIdOf(await runHostedPageTranslation(SENT_ID))).toBe(SENT_ID)
    })

    it("ignores an id from the server that is not a UUID", async () => {
      hostedStreamTextMock.mockRejectedValue(serverError({ requestId: "<script>" }))
      expect(await requestIdOf(await runHostedPageTranslation(SENT_ID))).toBe(SENT_ID)
    })

    it("gives a request sent without an id one of its own, and names it when it fails", async () => {
      hostedStreamTextMock.mockRejectedValue(serverError())

      const caught = await runHostedPageTranslation()

      const sent = (hostedStreamTextMock.mock.calls[0]![0] as { requestId?: string }).requestId
      expect(sent).toMatch(UUID)
      expect(await requestIdOf(caught)).toBe(sent)
    })

    it("keeps the error otherwise as it was, so retries read it the same", async () => {
      hostedStreamTextMock.mockRejectedValue(serverError({ requestId: SERVER_ID }))

      const caught = await runHostedPageTranslation(SENT_ID)

      expect(caught).toMatchObject({ code: "INTERNAL_SERVER_ERROR", status: 500 })
      expect(defaultRequestRetryPolicy.decide(caught, RETRY_CONTEXT).action).toBe(
        defaultRequestRetryPolicy.decide(serverError(), RETRY_CONTEXT).action,
      )
    })

    it("names the call when its stream breaks off without finishing", async () => {
      hostedStreamTextMock.mockResolvedValue(
        (async function* () {
          yield { type: "start" }
          yield { type: "text-delta", id: "text-1", text: "Hola" }
        })(),
      )
      expect(await requestIdOf(await runHostedPageTranslation(SENT_ID))).toBe(SENT_ID)
    })

    it("names the call on a custom action's failure across the port", async () => {
      hostedStreamStructuredObjectMock.mockRejectedValue(serverError({ requestId: SERVER_ID }))

      const message = await runHostedCustomActionOverPort("req-custom-action-id")

      expect(message?.error).toMatchObject({ builtInAiRequestId: SERVER_ID })
    })

    it("names the call on a hosted note suggestion's failure", async () => {
      hostedNoteSuggestionStreamMock.mockRejectedValue(serverError())
      const { runNoteSuggestionStreamInBackground } = await import("../background-stream")

      const caught = await runNoteSuggestionStreamInBackground({
        providerId: "read-frog-ai:gpt-6-luna",
        requestId: SENT_ID,
        instructions: "Suggest notes",
        prompt: "Selection",
      }).catch((error: unknown) => error)

      expect(await requestIdOf(caught)).toBe(SENT_ID)
    })

    it("names the call on a one-shot generation, such as a summary", async () => {
      hostedStreamTextMock.mockRejectedValue(serverError())
      const { generateTextForProviderRef } = await import("../background-stream")

      const caught = await generateTextForProviderRef({
        providerRef: {
          kind: "system",
          providerId: "read-frog-ai:gpt-6-luna",
          model: "gpt-6-luna",
          modelTier: "normal",
          modelRevision: "r1",
          reasoning: null,
        },
        hostedFeature: "pageTranslation",
        instructions: "Summarize",
        prompt: "Article",
        requestId: SENT_ID,
      }).catch((error: unknown) => error)

      expect(await requestIdOf(caught)).toBe(SENT_ID)
    })

    it.each([
      { code: "HOSTED_AI_QUOTA_EXHAUSTED", status: 429 },
      { code: "HOSTED_AI_TIER_RESTRICTED", status: 403 },
      { code: "HOSTED_AI_MODEL_UNAVAILABLE", status: 403 },
      { code: "UNAUTHORIZED", status: 401 },
    ])("leaves $code without an id: its message says what to do", async ({ code, status }) => {
      hostedStreamTextMock.mockRejectedValue(
        Object.assign(new Error("refused"), { code, status, data: { requestId: SERVER_ID } }),
      )
      expect(await requestIdOf(await runHostedPageTranslation(SENT_ID))).toBeUndefined()
    })

    it("names the call on a rate limit, which carries no instruction", async () => {
      hostedStreamTextMock.mockRejectedValue(
        Object.assign(new Error("Too Many Requests"), {
          code: "TOO_MANY_REQUESTS",
          status: 429,
          data: { quotaScope: "user", retryAfterMs: 1_000, requestId: SERVER_ID },
        }),
      )
      expect(await requestIdOf(await runHostedPageTranslation(SENT_ID))).toBe(SERVER_ID)
    })

    it("leaves a request that never left the extension without an id", async () => {
      const caught = await runHostedPageTranslation("not-a-uuid")
      expect((caught as Error).message).toBe("Invalid hosted AI request")
      expect(hostedStreamTextMock).not.toHaveBeenCalled()
      expect(await requestIdOf(caught)).toBeUndefined()
    })

    it("never tags a failure of the user's own provider", async () => {
      getModelByIdMock.mockRejectedValue(
        Object.assign(new Error("Invalid API key"), { data: { requestId: SERVER_ID } }),
      )
      const { handleStreamTextPort } = await import("../background-stream")
      const mockPort = createMockPort("stream-text")
      handleStreamTextPort(mockPort.port as never)
      await mockPort.emitMessage({
        type: "start",
        streamRequestId: "req-byok-error",
        payload: {
          providerKind: "local",
          providerId: "openai-default",
          requestId: SENT_ID,
          prompt: "Say hello",
        },
      })

      const errorMessage = mockPort.postMessage.mock.calls
        .map((call) => call[0] as { type: string; error?: Record<string, unknown> })
        .find((message) => message.type === "error")
      expect(errorMessage?.error?.message).toBe("Invalid API key")
      expect(errorMessage?.error).not.toHaveProperty("builtInAiRequestId")
    })
  })

  describe("Built-in AI diagnostics", () => {
    const INSTRUCTIONS = "Translate the page. Title: Frogs & Toads"
    const PROMPT = "Hello world"
    const PAGE_DIAGNOSTICS = {
      contextChars: 13,
      contentChars: 11,
      meta: {
        v: 1,
        task: "translate",
        segments: 1,
        smartContext: false,
        customPrompt: false,
        glossaryTerms: 0,
      },
    } as const

    function finishedStream() {
      return (async function* () {
        yield { type: "start" }
        yield { type: "text-delta", id: "text-1", text: "Hola" }
        yield { type: "finish", finishReason: "stop" }
      })()
    }

    function setAnalyticsEnabled(enabled: boolean) {
      return fakeBrowser.storage.local.set({ analyticsEnabled: enabled })
    }

    async function runPageTranslation(builtInAiDiagnostics?: unknown) {
      hostedStreamTextMock.mockResolvedValue(finishedStream())
      const { runStreamTextInBackground } = await import("../background-stream")
      return runStreamTextInBackground({
        providerKind: "system",
        providerId: "read-frog-ai:gpt-6-luna",
        hostedFeature: "pageTranslation",
        requestId: "123e4567-e89b-42d3-a456-426614174020",
        instructions: INSTRUCTIONS,
        prompt: PROMPT,
        builtInAiDiagnostics: builtInAiDiagnostics as never,
      })
    }

    /** The request as it went out, sent without diagnostics. */
    const PAGE_REQUEST = {
      instructions: INSTRUCTIONS,
      prompt: PROMPT,
      temperature: undefined,
      model: "gpt-6-luna",
      modelTier: "normal",
      requestId: "123e4567-e89b-42d3-a456-426614174020",
    }

    it("sends what the prompt was made of while Analytics is on", async () => {
      await setAnalyticsEnabled(true)

      const result = await runPageTranslation(PAGE_DIAGNOSTICS)

      expect(result.output).toBe("Hola")
      expect(hostedStreamTextMock).toHaveBeenCalledWith(
        {
          ...PAGE_REQUEST,
          diagnostics: {
            clientVersion: "1.0.0",
            instructionChars: INSTRUCTIONS.length + PROMPT.length - 13 - 11,
            contextChars: 13,
            contentChars: 11,
            meta: PAGE_DIAGNOSTICS.meta,
          },
        },
        { signal: undefined },
      )
    })

    it("leaves them out while Analytics is off, and sends the request otherwise the same", async () => {
      await setAnalyticsEnabled(false)

      const result = await runPageTranslation(PAGE_DIAGNOSTICS)

      expect(result.output).toBe("Hola")
      expect(hostedStreamTextMock).toHaveBeenCalledWith(PAGE_REQUEST, { signal: undefined })
      expect(hostedStreamTextMock.mock.calls[0]![0]).not.toHaveProperty("diagnostics")
    })

    it("sends the request without diagnostics that do not parse", async () => {
      await setAnalyticsEnabled(true)

      const result = await runPageTranslation({
        ...PAGE_DIAGNOSTICS,
        meta: { v: 1, task: "segmentation" },
      })

      expect(result.output).toBe("Hola")
      expect(hostedStreamTextMock).toHaveBeenCalledWith(PAGE_REQUEST, { signal: undefined })
      expect(hostedStreamTextMock.mock.calls[0]![0]).not.toHaveProperty("diagnostics")
    })

    it("sends a request that brought none as before", async () => {
      await setAnalyticsEnabled(true)

      await runPageTranslation()

      expect(hostedStreamTextMock).toHaveBeenCalledWith(PAGE_REQUEST, { signal: undefined })
      expect(hostedStreamTextMock.mock.calls[0]![0]).not.toHaveProperty("diagnostics")
    })

    it("carries a one-shot generation's diagnostics, such as a summary's", async () => {
      await setAnalyticsEnabled(true)
      hostedStreamTextMock.mockResolvedValue(finishedStream())
      const { generateTextForProviderRef } = await import("../background-stream")

      const instructions = "Summarize the article."
      const prompt = "Title: Frogs\n\nContent:\nFrogs croak."
      await generateTextForProviderRef({
        providerRef: {
          kind: "system",
          providerId: "read-frog-ai:gpt-6-luna",
          model: "gpt-6-luna",
          modelTier: "normal",
          modelRevision: "r1",
          reasoning: null,
        },
        hostedFeature: "pageTranslation",
        instructions,
        prompt,
        builtInAiDiagnostics: {
          contextChars: 5,
          contentChars: 12,
          meta: { v: 1, task: "summary" },
        },
      })

      expect(hostedStreamTextMock.mock.calls[0]![0].diagnostics).toEqual({
        clientVersion: "1.0.0",
        instructionChars: instructions.length + prompt.length - 5 - 12,
        contextChars: 5,
        contentChars: 12,
        meta: { v: 1, task: "summary" },
      })
    })

    it("sends a custom action's diagnostics in its feature's shape", async () => {
      await setAnalyticsEnabled(true)
      hostedStreamStructuredObjectMock.mockResolvedValue(
        (async function* () {
          yield { type: "text-delta", id: "text-1", text: '{"summary":"Frogs"}' }
          yield { type: "finish", finishReason: "stop" }
        })(),
      )
      const { runStructuredObjectStreamInBackground } = await import("../background-stream")

      const instructions = "Explain the selection."
      const prompt = "Selection: frog"
      await runStructuredObjectStreamInBackground({
        providerId: "read-frog-ai:gpt-6-luna",
        instructions,
        prompt,
        outputSchema: [{ name: "summary", type: "string" }],
        builtInAiDiagnostics: { contextChars: 0, contentChars: 4, meta: { v: 1, builtIn: true } },
      })

      expect(hostedStreamStructuredObjectMock.mock.calls[0]![0].diagnostics).toEqual({
        clientVersion: "1.0.0",
        instructionChars: instructions.length + prompt.length - 4,
        contextChars: 0,
        contentChars: 4,
        meta: { v: 1, builtIn: true },
      })
    })

    it("sends a note suggestion's diagnostics, and none while Analytics is off", async () => {
      const hostedObject = {
        action: { createNewDictionaryAction: false, targetActionId: null, summaryFieldName: null },
        notes: [],
      }
      const instructions = "Suggest words."
      const prompt = "Selected Text: frog"
      const run = async () => {
        hostedNoteSuggestionStreamMock.mockResolvedValue(
          (async function* () {
            yield { type: "text-delta", id: "text-1", text: JSON.stringify(hostedObject) }
            yield { type: "finish", finishReason: "stop" }
          })(),
        )
        const { runNoteSuggestionStreamInBackground } = await import("../background-stream")
        await runNoteSuggestionStreamInBackground({
          providerId: "read-frog-ai:gpt-6-luna",
          instructions,
          prompt,
          builtInAiDiagnostics: { contextChars: 0, contentChars: 4, meta: { v: 1 } },
        })
        return hostedNoteSuggestionStreamMock.mock.calls.at(-1)![0]
      }

      await setAnalyticsEnabled(true)
      expect((await run()).diagnostics).toEqual({
        clientVersion: "1.0.0",
        instructionChars: instructions.length + prompt.length - 4,
        contextChars: 0,
        contentChars: 4,
        meta: { v: 1 },
      })

      await setAnalyticsEnabled(false)
      expect(await run()).not.toHaveProperty("diagnostics")
    })
  })
})
