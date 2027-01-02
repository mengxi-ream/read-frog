import { expect, it, vi } from "vitest"
import { bytesToBase64 } from "@/utils/base64"
import { pngFile } from "@/utils/manga/__tests__/image-files"

const { onMessageMock, fetchMangaImageMock } = vi.hoisted(() => ({
  onMessageMock: vi.fn<(type: string, handler: (message: unknown) => unknown) => void>(),
  fetchMangaImageMock: vi.fn<() => Promise<Uint8Array<ArrayBuffer>>>(),
}))

vi.mock("@/utils/message", () => ({ onMessage: onMessageMock }))
vi.mock("@/utils/orpc/background-client", () => ({ backgroundOrpcClient: {} }))
vi.mock("../../analytics", () => ({ captureMangaEventInBackground: vi.fn<() => void>() }))
vi.mock("../canvas-recorder", () => ({ setupMangaCanvasRecorder: vi.fn<() => void>() }))
vi.mock("../fetch-image", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../fetch-image")>()),
  fetchMangaImage: fetchMangaImageMock,
}))

const { setupMangaHandlers } = await import("../index")

// A page goes by it to tell whether the picture can be one of a chapter's, and how many it counts as.
it.each([
  ["a picture", pngFile(800, 1200), { width: 800, height: 1200 }],
  ["what the server doesn't read", new TextEncoder().encode("<svg/>"), { width: 0, height: 0 }],
])("says how large %s is that a page asks for", async (_, bytes, size) => {
  setupMangaHandlers()
  fetchMangaImageMock.mockResolvedValue(bytes)
  const handler = onMessageMock.mock.calls.findLast(([name]) => name === "fetchMangaImageBytes")![1]
  const data = { url: "https://manga.example/1.png", page: "https://manga.example", referrer: "" }
  expect(await handler({ data, sender: { tab: { id: 7 } } })).toEqual({
    base64: bytesToBase64(bytes),
    ...size,
  })
})
