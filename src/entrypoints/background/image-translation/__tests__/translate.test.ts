import type { ImageTranslationInput } from "@read-frog/api-contract"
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

/** The dark page of a picture that is on a veil of half a colour. */
const BEHIND = ["rgba(255, 255, 255, 0.5)", "rgb(13, 17, 23)"]

function ask(file: Uint8Array, signal = new AbortController().signal) {
  const request: Extract<ImageTranslationPortRequest, { type: "translate" }> = {
    type: "translate",
    kind: "standard",
    source: { kind: "bytes", base64: bytesToBase64(file) },
    behind: BEHIND,
    targetLanguage: "zh-Hans",
  }
  return translatePicture(request, signal)
}

/** What `ask` resolves to for a picture that nothing shows through. */
const ANSWER = { result: RESULT, isSeeThrough: false }

const sent = () => translateMock.mock.calls.map(([input]) => input)

/** A browser that decodes any file to a picture of one pixel, `alpha` opaque; what it draws then. */
function stubDrawing(alpha: number) {
  const drawn: string[] = []
  vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1, close: () => {} }))
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext = () => ({
        fillStyle: "",
        clearRect: () => {},
        fillRect(this: { fillStyle: string }) {
          drawn.push(this.fillStyle)
        },
        drawImage: () => drawn.push("picture"),
        getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, alpha]) }),
      })
      convertToBlob = async ({ type }: { type: string }) => {
        drawn.push(type)
        return new Blob([pngFile(1, 1)])
      }
    },
  )
  return drawn
}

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
    expect(await ask(file)).toEqual(ANSWER)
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
    expect(await ask(file)).toEqual(ANSWER)
    expect(sent().map(({ image }) => image)).toEqual([undefined])

    translateMock.mockReset()
    translateMock.mockImplementationOnce(refuse("MANGA_IMAGE_REQUIRED"))
    translateMock.mockImplementationOnce(async () => answer(RESULT, DONE))
    expect(await ask(file)).toEqual(ANSWER)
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
          clearRect: () => {},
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

  // Re-encoded, it would have another fingerprint than for other readers.
  it("sends an opaque PNG byte for byte", async () => {
    stubDrawing(255)
    const file = pngFile(800, 500)
    expect(await ask(file)).toEqual(ANSWER)
    expect(sent()).toMatchObject([{ image: bytesToBase64(file) }])
  })

  it("lays one with see-through parts on what is behind it on its page", async () => {
    const drawn = stubDrawing(254)
    expect(await ask(pngFile(800, 500))).toEqual({ result: RESULT, isSeeThrough: true })
    expect(drawn.slice(1)).toEqual(["#ffffff", BEHIND[1], BEHIND[0], "picture", "image/png"])
    const laid = pngFile(1, 1)
    const fingerprint = createHash("sha256").update(laid).digest("hex")
    expect(sent()).toMatchObject([{ fingerprint, image: bytesToBase64(laid) }])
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

  it("gives the translation all the same where the picture can't be looked at for bars", async () => {
    vi.stubGlobal("createImageBitmap", () => Promise.reject(new Error("no memory")))
    const text = { id: 0, cx: 5, cy: 5, width: 8, height: 4, angle: 0, vertical: false }
    const looks = { lineCount: 2, lineHeight: 2, align: "left", roomLeft: 0, roomRight: 0 }
    const colors = { color: "#000000", background: "#ffffff", outline: false, weight: 400 }
    const result = { ...RESULT, texts: [{ ...text, ...looks, ...colors, source: "a", text: "b" }] }
    translateMock.mockImplementation(async () => answer(result, DONE))
    expect(await ask(jpegFile(800, 500))).toEqual({ result, isSeeThrough: false })
  })

  it("passes over a part it doesn't know", async () => {
    translateMock.mockImplementation(async () => answer(RESULT, { type: "newer" }, DONE))
    expect(await ask(pngFile(800, 500))).toEqual(ANSWER)
  })

  it("asks again where the API had no room, for half a minute at most", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "Date"] })
    translateMock.mockImplementationOnce(refuse("MANGA_RATE_LIMITED", { retryAfterMs: 4000 }))
    const answered = ask(pngFile(800, 500))
    await vi.waitFor(() => expect(sent()).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(4100)
    expect(await answered).toEqual(ANSWER)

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
