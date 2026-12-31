import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { readAdaptedSites } from "@/utils/manga/adapted-sites"

type Handler = (message: { data: unknown; sender: unknown }) => unknown

const { onMessageMock, captureMock } = vi.hoisted(() => ({
  onMessageMock: vi.fn<(type: string, handler: Handler) => void>(),
  captureMock: vi.fn<(...args: unknown[]) => Promise<void>>(),
}))

vi.mock("@/utils/orpc/background-client", () => ({ backgroundOrpcClient: {} }))
vi.mock("@/utils/message", () => ({ onMessage: onMessageMock }))
vi.mock("../../analytics", () => ({ captureMangaEventInBackground: captureMock }))
vi.mock("../canvas-recorder", () => ({ setupMangaCanvasRecorder: () => {} }))

const { setupMangaHandlers } = await import("../index")

const TAB = { id: 1, url: "https://site.example/read/some-title/12", incognito: false }

/** A page in `tab` tells the background. */
async function tell(type: string, data: unknown, tab: unknown = TAB) {
  await onMessageMock.mock.calls.findLast(([name]) => name === type)![1]({ data, sender: { tab } })
}

const keep = (shape: string, tab: unknown = TAB) =>
  tell("keepAdaptedMangaSite", { shapes: [shape] }, tab)
const forget = (shape: string, tab: unknown = TAB) => tell("forgetAdaptedMangaSite", { shape }, tab)

beforeEach(() => {
  fakeBrowser.reset()
  captureMock.mockReset()
  setupMangaHandlers()
})

describe("the sites manga translation adapted to", () => {
  it("keeps each once, those of two tabs at once too, and forgets all of a site", async () => {
    await Promise.all([
      keep("one.example/read/*"),
      keep("two.example/*"),
      keep("one.example/read/*"),
    ])
    await expect(readAdaptedSites()).resolves.toEqual(["two.example/*", "one.example/read/*"])
    await keep("one.example/*/*")
    await forget("one.example/viewer?id")
    await expect(readAdaptedSites()).resolves.toEqual(["two.example/*"])
  })

  it("keeps the last hundred", async () => {
    for (let index = 0; index <= 100; index++) await keep(`site-${index}.example/*`)
    const kept = await readAdaptedSites()
    expect(kept).toHaveLength(100)
    expect(kept.at(0)).toBe("site-1.example/*")
    expect(kept.at(-1)).toBe("site-100.example/*")
  })

  it("keeps nothing of a private window, where one can still be forgotten", async () => {
    const privateTab = { ...TAB, incognito: true }
    await keep("one.example/*")
    await keep("two.example/*", privateTab)
    await expect(readAdaptedSites()).resolves.toEqual(["one.example/*"])
    await forget("one.example/*", privateTab)
    await expect(readAdaptedSites()).resolves.toEqual([])
  })
})

describe("what is reported of it", () => {
  // The tab would have the event say which site someone reads.
  it("says what came of it, and never where", async () => {
    await tell("reportMangaAdaptation", { result: "translated", ruleId: null })
    expect(captureMock.mock.calls).toEqual([
      [{ event: "manga_adaptation", properties: { result: "translated" } }],
    ])
  })

  it("names the rule that found nothing once pages were translated without it", async () => {
    await tell("reportMangaAdaptation", { result: "started", ruleId: "manga-one" })
    await tell("reportMangaAdaptation", { result: "translated", ruleId: "manga-one" })
    expect(captureMock.mock.calls).toEqual([
      [{ event: "manga_adaptation", properties: { result: "started" } }],
      [{ event: "manga_adaptation", properties: { result: "translated" } }],
      [{ event: "manga_rule_found_nothing", properties: { rule_id: "manga-one" } }],
    ])
  })
})
