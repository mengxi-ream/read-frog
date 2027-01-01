// @vitest-environment jsdom
import type { PictureController } from "../controller"
import type { ImageTranslationPlan } from "@/utils/image-translation/protocol"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { URL_CHANGE_EVENT } from "../../../host/listen"
import { PictureGate } from "../gate"

const { planMock, mangaMock, takenMock, startMock, toggleMock, offerMock, underMock } = vi.hoisted(
  () => ({
    planMock: vi.fn<(fresh: boolean) => Promise<ImageTranslationPlan | null>>(),
    /** What the background is told of manga translation in the page. */
    mangaMock: vi.fn<(on: boolean) => void>(),
    takenMock: vi.fn<PictureController["isTaken"]>(),
    startMock: vi.fn<PictureController["start"]>(),
    toggleMock: vi.fn<PictureController["toggle"]>(),
    offerMock: vi.fn<PictureController["offer"]>(),
    underMock: vi.fn<() => HTMLImageElement | null>(),
  }),
)

vi.mock("@/utils/message", () => ({
  sendMessage: async (type: string, data: { fresh: boolean; on: boolean }) => {
    if (type === "mangaPageChanged") mangaMock(data.on)
    return type === "getImageTranslationPlan" ? planMock(data.fresh) : true
  },
}))
vi.mock("@/utils/manga/access", () => ({
  watchMangaAccess: (hear: (allowed: boolean) => void) => {
    hear(true)
    return () => {}
  },
}))
vi.mock("../controller", () => ({
  PictureController: class {
    start = startMock
    toggle = toggleMock
    isTaken = takenMock
    offer = offerMock
    gateChanged = () => {}
  },
}))
// jsdom has no layout.
vi.mock("../find-picture", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../find-picture")>()),
  pictureAt: underMock,
  pictureClearOfText: underMock,
}))

let gate: PictureGate

function addPicture(src: string): HTMLImageElement {
  const image = document.createElement("img")
  image.src = src
  document.body.append(image)
  return image
}

const rightClick = (image: Element) =>
  image.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, composed: true }))

function turnOn(config = DEFAULT_CONFIG) {
  gate.update({ config, pageTranslated: true, mangaOn: false })
}

beforeEach(() => {
  document.body.replaceChildren()
  vi.resetAllMocks()
  underMock.mockReturnValue(null)
  gate = new PictureGate()
})

afterEach(() => {
  gate.dispose()
  vi.useRealTimers()
  window.history.replaceState(null, "", "/")
})

describe("the picture an item of the right-click menu means", () => {
  const A = "https://site.example/a.png"
  const B = "https://site.example/b.png"

  it.each([
    ["the one clicked, of two that show the same file", [A, A], 1, A, 1],
    ["the one the menu names, where the last click heard was on another", [A, B], 0, B, 1],
    ["the one clicked, where the menu has no address for it", [A, B], 1, "", 1],
  ])("is %s", async (_name, sources, clicked, address, meant) => {
    turnOn()
    const pictures = sources.map(addPicture)
    rightClick(pictures[clicked]!)
    await gate.translateFromContextMenu("standard", address, false)
    expect(startMock).toHaveBeenCalledExactlyOnceWith(pictures[meant], "standard", "context_menu")
  })
})

describe("the hover translation hotkey", () => {
  const POINT = { x: 1, y: 1 }

  it("means the picture until the account is known to have no picture translation", async () => {
    turnOn()
    const picture = addPicture("https://site.example/a.png")
    underMock.mockReturnValue(picture)
    planMock.mockResolvedValue({ plan: "free", askedAt: Date.now() })
    expect(gate.hotkeyPictureAt(POINT, null)).toBe(picture)
    expect(await gate.toggleByHotkey(picture)).toBe(false)
    expect(gate.hotkeyPictureAt(POINT, null)).toBeNull()
    expect(toggleMock).not.toHaveBeenCalled()
  })

  it("translates the picture for an account that has it", async () => {
    turnOn()
    const picture = addPicture("https://site.example/a.png")
    planMock.mockResolvedValue({ plan: "pro", askedAt: Date.now() })
    expect(await gate.toggleByHotkey(picture)).toBe(true)
    await vi.waitFor(() => expect(toggleMock).toHaveBeenCalledExactlyOnceWith(picture, "shortcut"))
  })

  it("asks again a minute after a plan without it, which may have been a better one since", async () => {
    turnOn()
    const picture = addPicture("https://site.example/a.png")
    underMock.mockReturnValue(picture)
    planMock.mockImplementation(async (fresh) =>
      fresh ? { plan: "pro", askedAt: Date.now() } : { plan: "free", askedAt: Date.now() - 65_000 },
    )
    expect(await gate.toggleByHotkey(picture)).toBe(true)
    await vi.waitFor(() => expect(toggleMock).toHaveBeenCalledOnce())
  })

  it("takes a translation off whatever is known of the plan", async () => {
    turnOn()
    const picture = addPicture("https://site.example/a.png")
    underMock.mockReturnValue(picture)
    planMock.mockResolvedValue({ plan: "pro", askedAt: Date.now() })
    await gate.toggleByHotkey(picture)
    await vi.waitFor(() => expect(toggleMock).toHaveBeenCalledOnce())

    takenMock.mockReturnValue(true)
    planMock.mockReset().mockResolvedValue({ plan: "free", askedAt: Date.now() })
    await gate.askPlan(false)
    planMock.mockReset().mockReturnValue(new Promise(() => {}))
    expect(gate.hotkeyPictureAt(POINT, null)).toBe(picture)
    expect(await gate.toggleByHotkey(picture)).toBe(true)
    expect(toggleMock).toHaveBeenCalledTimes(2)
  })

  it("doesn't wait long for a server that doesn't answer", async () => {
    vi.useFakeTimers()
    turnOn()
    planMock.mockReturnValue(new Promise(() => {}))
    const toggled = gate.toggleByHotkey(addPicture("https://site.example/a.png"))
    await vi.advanceTimersByTimeAsync(2000)
    expect(await toggled).toBe(false)
  })
})

it("says of each page whether manga translation is on in it, also of one that came back", () => {
  const told = () => mangaMock.mock.calls.map(([on]) => on)
  turnOn()
  turnOn()
  expect(told()).toEqual([false])
  gate.update({ config: DEFAULT_CONFIG, pageTranslated: true, mangaOn: true })
  expect(told()).toEqual([false, true])
  const comeBack = (persisted: boolean) =>
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }))
  comeBack(false)
  comeBack(true)
  expect(told()).toEqual([false, true, true])
})

it("says nothing for a page the browser loads ahead until the reader goes there", () => {
  Object.defineProperty(document, "prerendering", { value: true, configurable: true })
  turnOn()
  expect(mangaMock).not.toHaveBeenCalled()
  Reflect.deleteProperty(document, "prerendering")
  document.dispatchEvent(new Event("prerenderingchange"))
  expect(mangaMock).toHaveBeenCalledExactlyOnceWith(false)
})

it("brings the buttons out again once a site has moved on from the part they are hidden on", async () => {
  vi.useFakeTimers()
  window.history.replaceState(null, "", "/cart")
  turnOn({
    ...DEFAULT_CONFIG,
    imageTranslation: {
      ...DEFAULT_CONFIG.imageTranslation,
      buttonsHiddenPatterns: [`${window.location.host}/cart`],
    },
  })
  underMock.mockReturnValue(addPicture("https://site.example/a.png"))
  const rest = async () => {
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 5, clientY: 5 }))
    await vi.advanceTimersByTimeAsync(500)
  }
  await rest()
  expect(offerMock).not.toHaveBeenCalled()

  window.history.replaceState(null, "", "/shoes")
  window.dispatchEvent(new CustomEvent(URL_CHANGE_EVENT))
  await rest()
  expect(offerMock).toHaveBeenCalledOnce()
})
