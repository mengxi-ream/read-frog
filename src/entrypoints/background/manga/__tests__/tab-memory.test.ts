import { beforeEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { EMPTY_MANGA_TAB_MEMORY } from "@/utils/manga/tab-memory"

const { onMessageMock } = vi.hoisted(() => ({
  onMessageMock: vi.fn<(type: string, handler: (message: unknown) => unknown) => void>(),
}))

vi.mock("@/utils/message", () => ({ onMessage: onMessageMock }))
vi.mock("@/utils/orpc/background-client", () => ({ backgroundOrpcClient: {} }))
vi.mock("../../analytics", () => ({ captureMangaEventInBackground: vi.fn<() => void>() }))
vi.mock("../canvas-recorder", () => ({ setupMangaCanvasRecorder: vi.fn<() => void>() }))

const { setupMangaHandlers } = await import("../index")

/** The background's answer to a page in the tab `id`. */
function ask(id: number, type: string, data?: unknown) {
  const handler = onMessageMock.mock.calls.findLast(([name]) => name === type)![1]
  return handler({ data, sender: { tab: { id } } })
}

beforeEach(() => {
  fakeBrowser.reset()
  setupMangaHandlers()
})

it("keeps what came of manga translation on every site of a tab, until the tab closes", async () => {
  const a = { host: "www.a.example", listedAs: ["*.a.example"] }
  const b = { host: "b.example", listedAs: ["*.b.example"] }
  // All tabs share one stored record, and may write to it at the same moment.
  await Promise.all([
    ask(7, "changeMangaTabMemory", { kind: "off", ...a }),
    ask(9, "changeMangaTabMemory", { kind: "ranOut", ...b }),
    ask(7, "changeMangaTabMemory", { kind: "on", ...b }),
  ])
  const memory = { on: "b.example", ranOut: false, off: ["*.a.example"] }
  expect(await ask(7, "getMangaTabMemory")).toEqual(memory)
  expect(await ask(9, "getMangaTabMemory")).toEqual({ on: null, ranOut: true, off: [] })
  expect(await ask(8, "getMangaTabMemory")).toEqual(EMPTY_MANGA_TAB_MEMORY)

  await fakeBrowser.tabs.onRemoved.trigger(9, { windowId: 1, isWindowClosing: false })
  await vi.waitFor(async () => {
    expect(await ask(9, "getMangaTabMemory")).toEqual(EMPTY_MANGA_TAB_MEMORY)
  })
  expect(await ask(7, "getMangaTabMemory")).toEqual(memory)
})
