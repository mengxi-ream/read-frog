// @vitest-environment jsdom
import type { PictureController } from "../controller"
import type { ImageTranslationPlan } from "@/utils/image-translation/protocol"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { URL_CHANGE_EVENT } from "../../../host/listen"
import { PictureGate } from "../gate"

const {
  planMock,
  mangaMock,
  askAccessMock,
  access,
  takenMock,
  startMock,
  toggleMock,
  offerMock,
  underMock,
  isMangaDoneMock,
} = vi.hoisted(() => ({
  planMock: vi.fn<(fresh: boolean) => Promise<ImageTranslationPlan | null>>(),
  /** What the background is told of manga translation in the page. */
  mangaMock: vi.fn<(on: boolean) => void>(),
  /** The background is asked whether the account is let in. */
  askAccessMock: vi.fn<() => void>(),
  access: { allowed: true, hear: (_allowed: boolean) => {} },
  takenMock: vi.fn<PictureController["isTaken"]>(),
  startMock: vi.fn<PictureController["start"]>(),
  toggleMock: vi.fn<PictureController["toggle"]>(),
  offerMock: vi.fn<PictureController["offer"]>(),
  underMock: vi.fn<() => HTMLImageElement | null>(),
  isMangaDoneMock: vi.fn<(image: HTMLImageElement) => boolean>(),
}))

vi.mock("@/utils/message", () => ({
  sendMessage: async (type: string, data: { fresh: boolean; on: boolean }) => {
    if (type === "mangaPageChanged") mangaMock(data.on)
    if (type === "getMangaAccess") askAccessMock()
    return type === "getImageTranslationPlan" ? planMock(data.fresh) : true
  },
}))
vi.mock("@/utils/manga/access", () => ({
  watchMangaAccess: (hear: (allowed: boolean) => void) => {
    access.hear = hear
    hear(access.allowed)
    return () => {}
  },
}))
vi.mock("../../manga/controller", () => ({
  getMangaController: () => ({ isDone: isMangaDoneMock }),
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

function turnOn(config = DEFAULT_CONFIG, pageTranslated = true) {
  gate.update({ config, pageTranslated, mangaOn: false })
}

/** The pointer comes to rest; for fake timers. */
async function rest() {
  window.dispatchEvent(new MouseEvent("pointermove", { clientX: 5, clientY: 5 }))
  await vi.advanceTimersByTimeAsync(500)
}

beforeEach(() => {
  document.body.replaceChildren()
  vi.resetAllMocks()
  underMock.mockReturnValue(null)
  access.allowed = true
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
  await rest()
  expect(offerMock).not.toHaveBeenCalled()

  window.history.replaceState(null, "", "/shoes")
  window.dispatchEvent(new CustomEvent(URL_CHANGE_EVENT))
  await rest()
  expect(offerMock).toHaveBeenCalledOnce()
})

describe("the pointer at rest on a picture", () => {
  const JAPANESE = "寒い夜が続いています。この毛布は軽くて厚く、洗濯機で洗えます。"
  const CHINESE = "独自开车上班的人，每周少睡三个半小时以上，坐火车的人情况要好一些。"
  const TRADITIONAL = "獨自開車上班的人，每週少睡三個半小時以上，坐火車的人情況會好一些。"
  const ENGLISH = "People who drive to work alone lose hours of sleep every single week."
  // A reader of Simplified Chinese who has pages in English left alone.
  const { page } = DEFAULT_CONFIG.pageTranslation
  const CONFIG = {
    ...DEFAULT_CONFIG,
    language: { ...DEFAULT_CONFIG.language, targetCode: "zh-Hans" as const },
    pageTranslation: {
      ...DEFAULT_CONFIG.pageTranslation,
      page: { ...page, skipLanguages: ["en" as const] },
    },
  }
  const text = document.createElement("p")
  const write = (words: string) => {
    text.textContent = words
  }

  beforeEach(() => {
    vi.useFakeTimers()
    document.body.append(text)
    underMock.mockReturnValue(addPicture("https://site.example/a.png"))
  })

  it.each([
    ["in a language they don't read", JAPANESE, false, true],
    ["in their own language", CHINESE, false, false],
    ["in Chinese written the other way", TRADITIONAL, false, false],
    ["in one they have left alone", ENGLISH, false, false],
    ["without words", "", false, true],
    ["in their own language, but translated", CHINESE, true, true],
  ])("on a page %s", async (_name, words, translated, out) => {
    write(words)
    turnOn(CONFIG, translated)
    await rest()
    expect(offerMock).toHaveBeenCalledTimes(out ? 1 : 0)
  })

  it("leaves a picture to manga translation's own bar, and no other", async () => {
    write(JAPANESE)
    turnOn(CONFIG, false)
    const translated = addPicture("https://site.example/1.png")
    isMangaDoneMock.mockImplementation((image) => image === translated)
    underMock.mockReturnValue(translated)
    await rest()
    expect(offerMock).not.toHaveBeenCalled()
    const other = addPicture("https://site.example/2.png")
    underMock.mockReturnValue(other)
    await rest()
    expect(offerMock).toHaveBeenCalledExactlyOnceWith(other, "picture_buttons")
  })

  it("goes by what the page shows by then, where a site changes its address first", async () => {
    write(CHINESE)
    turnOn(CONFIG, false)
    const moveOn = async (address: string, words: string) => {
      window.history.pushState(null, "", address)
      window.dispatchEvent(new CustomEvent(URL_CHANGE_EVENT))
      await vi.advanceTimersByTimeAsync(300)
      write(words)
      await rest()
    }
    await moveOn("/watch?v=ja", JAPANESE)
    expect(offerMock).toHaveBeenCalledOnce()
    await moveOn("/watch?v=zh", CHINESE)
    expect(offerMock).toHaveBeenCalledOnce()
  })

  it("has the access asked for once a page, and brings the buttons out with the answer", async () => {
    access.allowed = false
    write(CHINESE)
    turnOn(CONFIG, false)
    await rest()
    expect(askAccessMock).not.toHaveBeenCalled()

    write(JAPANESE)
    await rest()
    await rest()
    expect(askAccessMock).toHaveBeenCalledOnce()
    expect(offerMock).not.toHaveBeenCalled()

    access.hear(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(offerMock).toHaveBeenCalledOnce()
  })
})
