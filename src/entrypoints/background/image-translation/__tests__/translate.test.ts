import type { ImageTranslationInput } from "@/utils/image-translation/contract"
import type { ImageTranslationPortRequest } from "@/utils/image-translation/protocol"
import { createHash } from "node:crypto"
import { ORPCError } from "@orpc/client"
import { MANGA_MAX_SIDE_PX } from "@read-frog/api-contract"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { base64ToBytes, bytesToBase64 } from "@/utils/base64"
import { gifFile, jpegFile, pngFile } from "@/utils/manga/__tests__/image-files"
import { translatePicture } from "../translate"

const { translateMock, keepRefusalMock } = vi.hoisted(() => ({
  translateMock:
    vi.fn<(input: ImageTranslationInput, options: { signal: AbortSignal }) => unknown>(),
  keepRefusalMock: vi.fn<() => Promise<void>>(),
}))

vi.mock("@/utils/orpc/background-client", () => ({
  backgroundOrpcClient: { imageTranslation: { translate: translateMock } },
}))

vi.mock("../../manga/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../manga/access")>()),
  keepMangaRefusal: keepRefusalMock,
}))

const RESULT = { type: "translated", width: 10, height: 10, texts: [], patches: [] }
const DONE = { type: "done", pages: 1, charged: 1, cached: false }

async function* answer(...parts: unknown[]) {
  yield* parts
}

const refuse = (code: string, data?: unknown) => () => Promise.reject(new ORPCError(code, { data }))

/** A file of so many bytes. */
function sized(file: Uint8Array, bytes: number): Uint8Array {
  const whole = new Uint8Array(bytes)
  whole.set(file)
  return whole
}

function ask(file: Uint8Array, signal = new AbortController().signal) {
  const request: Extract<ImageTranslationPortRequest, { type: "translate" }> = {
    type: "translate",
    kind: "standard",
    source: { kind: "bytes", base64: bytesToBase64(file) },
    targetLanguage: "zh-Hans",
  }
  return translatePicture(request, signal)
}

const sent = () => translateMock.mock.calls.map(([input]) => input)

beforeEach(() => {
  translateMock.mockReset().mockImplementation(async () => answer(RESULT, DONE))
  keepRefusalMock.mockReset().mockResolvedValue()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("what is sent of a picture", () => {
  it("sends a small file as it is, at once", async () => {
    const file = sized(pngFile(800, 500), 250_000)
    expect(await ask(file)).toEqual({ result: RESULT })
    expect(sent()).toEqual([
      {
        kind: "standard",
        fingerprint: createHash("sha256").update(file).digest("hex"),
        targetLanguage: "zh-Hans",
        image: bytesToBase64(file),
      },
    ])
  })

  it("asks for a larger one without it, and sends it only when that is asked for", async () => {
    const file = sized(pngFile(800, 500), 300_000)
    expect(await ask(file)).toEqual({ result: RESULT })
    expect(sent().map(({ image }) => image)).toEqual([undefined])

    translateMock.mockReset()
    translateMock.mockImplementationOnce(refuse("MANGA_IMAGE_REQUIRED"))
    translateMock.mockImplementationOnce(async () => answer(RESULT, DONE))
    expect(await ask(file)).toEqual({ result: RESULT })
    expect(sent().map(({ image }) => image)).toEqual([undefined, bytesToBase64(file)])
  })

  it("sends one past the contract's limits as a smaller JPEG, which its fingerprint names", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({
      width: MANGA_MAX_SIDE_PX * 2,
      height: 1000,
      close: () => {},
    }))
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        constructor(
          readonly width: number,
          readonly height: number,
        ) {}
        getContext = () => ({
          fillRect: () => {},
          drawImage: () => {},
          getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255]) }),
        })
        convertToBlob = async () => new Blob([jpegFile(this.width, this.height)])
      },
    )
    await ask(pngFile(MANGA_MAX_SIDE_PX * 2, 1000))
    const [{ image, fingerprint }] = sent() as [Required<ImageTranslationInput>]
    const bytes = base64ToBytes(image)
    expect([...bytes.subarray(0, 2)]).toEqual([0xff, 0xd8])
    expect(fingerprint).toBe(createHash("sha256").update(bytes).digest("hex"))
  })

  it("sends no animated picture", async () => {
    expect(await ask(gifFile(300, 200, 3))).toEqual({ failure: { kind: "unsupported" } })
    expect(sent()).toEqual([])
  })
})

describe("what comes of an error", () => {
  const plan = { requiredPlan: "ultra" }
  it.each([
    ["UNAUTHORIZED", undefined, { kind: "signedOut" }],
    ["IMAGE_TRANSLATION_PLAN_REQUIRED", plan, { kind: "plan", ...plan }],
    ["IMAGE_TRANSLATION_REFUSED", undefined, { kind: "refused" }],
    ["MANGA_IMAGE_REJECTED", { reason: "undecodable" }, { kind: "unsupported" }],
    ["MANGA_UNAVAILABLE", undefined, { kind: "failed" }],
    ["MANGA_BETA_RESTRICTED", undefined, { kind: "restricted" }],
  ])("%s", async (code, data, failure) => {
    translateMock.mockImplementation(refuse(code, data))
    expect(await ask(pngFile(800, 500))).toEqual({ failure })
    expect(sent()).toHaveLength(1)
    expect(keepRefusalMock).toHaveBeenCalledTimes(failure.kind === "restricted" ? 1 : 0)
  })

  it("counts no answer that breaks off before it is done", async () => {
    translateMock.mockImplementation(async () => answer(RESULT))
    expect(await ask(pngFile(800, 500))).toEqual({ failure: { kind: "failed" } })
  })

  it("passes over a part it doesn't know", async () => {
    translateMock.mockImplementation(async () => answer({ type: "newer" }, RESULT, DONE))
    expect(await ask(pngFile(800, 500))).toEqual({ result: RESULT })
  })

  it("asks again where the API had no room, for half a minute at most", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "Date"] })
    translateMock.mockImplementationOnce(refuse("MANGA_RATE_LIMITED", { retryAfterMs: 4000 }))
    const answered = ask(pngFile(800, 500))
    await vi.waitFor(() => expect(sent()).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(4100)
    expect(await answered).toEqual({ result: RESULT })

    translateMock
      .mockReset()
      .mockImplementation(refuse("MANGA_RATE_LIMITED", { retryAfterMs: 9000 }))
    const givenUp = ask(pngFile(800, 500))
    await vi.waitFor(() => expect(sent()).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(31_000)
    expect(await givenUp).toEqual({ failure: { kind: "busy" } })
    expect(sent()).toHaveLength(4)
  })

  it("gives a silent API up after a minute and a half", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "Date"] })
    translateMock.mockImplementation(
      (_input, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason))
        }),
    )
    const answered = ask(pngFile(800, 500))
    await vi.waitFor(() => expect(sent()).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(100_000)
    expect(await answered).toEqual({ failure: { kind: "timeout" } })
  })

  it("doesn't add the time a large file may take to go to the wait for its answer", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "Date"] })
    translateMock.mockImplementationOnce(refuse("MANGA_IMAGE_REQUIRED"))
    translateMock.mockImplementationOnce(async (_input, { signal }) =>
      (async function* () {
        await new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason))
        })
        yield RESULT
      })(),
    )
    const answered = ask(sized(pngFile(800, 500), 2_000_000))
    await vi.waitFor(() => expect(sent()).toHaveLength(2))
    await vi.advanceTimersByTimeAsync(100_000)
    expect(await answered).toEqual({ failure: { kind: "timeout" } })
  })
})
