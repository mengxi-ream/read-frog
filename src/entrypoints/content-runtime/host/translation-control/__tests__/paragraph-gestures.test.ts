import type { TapOrder } from "../touch-taps"
// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import type { PageGesture, ParagraphGesture } from "@/types/config/translate"
import type { Point } from "@/types/dom"
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { storage } from "#imports"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { setPictureActions } from "@/utils/content-runtime/pictures"
import { markPagePanelOpen } from "@/utils/page-panels"
import { registerParagraphGestures, type TappedParagraph } from "../paragraph-gestures"

const mocks = vi.hoisted(() => ({
  blockAt: vi.fn<(point: { x: number; y: number }) => Element | null>(),
  taps: {} as import("../touch-taps").TapListeners,
}))

vi.mock("@/utils/host/dom/find", () => ({ findNearestAncestorBlockNodeAt: mocks.blockAt }))
vi.mock("../touch-taps", () => ({
  watchTaps: (listeners: import("../touch-taps").TapListeners) => {
    mocks.taps = listeners
    return () => {}
  },
}))

function configWith(paragraph: ParagraphGesture, page: PageGesture = "fourFingerTap"): Config {
  const { pageTranslation } = DEFAULT_CONFIG
  return {
    ...DEFAULT_CONFIG,
    pageTranslation: {
      ...pageTranslation,
      gestures: { paragraph, page },
    },
  }
}

const ALONE: TapOrder = { isSecond: false, hasSecond: Promise.resolve(false) }
const ON_PARAGRAPH: Point = { x: 10, y: 10 }
const IN_MARGIN: Point = { x: 10, y: 60 }

describe("registerParagraphGestures", () => {
  let stop: () => void

  afterEach(() => {
    stop()
    vi.clearAllMocks()
    document.body.replaceChildren()
  })

  function setUp(gesture: ParagraphGesture, page?: PageGesture) {
    document.body.innerHTML = "<article><p>One.</p><p>Two.</p></article>"
    const article = document.querySelector("article")!
    const paragraph = document.querySelector("p")!
    mocks.blockAt.mockImplementation((point) => (point === ON_PARAGRAPH ? paragraph : article))
    const onTrigger = vi.fn<(paragraph: TappedParagraph, config: Config) => void>()
    let config = configWith(gesture, page)
    stop = registerParagraphGestures({ getConfig: async () => config, onTrigger })
    return {
      paragraph,
      onTrigger,
      change: (next: ParagraphGesture) => (config = configWith(next)),
      turnPageTranslationOff: () => {
        config = { ...config, pageTranslation: { ...config.pageTranslation, enabled: false } }
      },
    }
  }

  it.each([
    ["first", [IN_MARGIN, ON_PARAGRAPH]],
    ["second", [ON_PARAGRAPH, IN_MARGIN]],
  ])("translates the paragraph when the %s finger is in the margin beside it", async (_, taps) => {
    const { paragraph, onTrigger } = setUp("twoFingerTap")
    mocks.taps.onTap!(taps, ALONE)
    await vi.waitFor(() => expect(onTrigger).toHaveBeenCalledOnce())
    const [tapped] = onTrigger.mock.calls[0]!
    expect([tapped.block, tapped.text]).toEqual([paragraph, undefined])
  })

  describe("with no finger on a paragraph", () => {
    // jsdom lays nothing out.
    const layOut = (
      boxes: Record<string, [x: number, y: number, width: number, height: number]>,
    ) => {
      for (const [selector, box] of Object.entries(boxes)) {
        const rect = new DOMRect(...box)
        document.querySelector(selector)!.getBoundingClientRect = () => rect
      }
    }
    async function tap(points: Point[]) {
      const onTrigger = vi.fn<(paragraph: TappedParagraph, config: Config) => void>()
      stop = registerParagraphGestures({
        getConfig: async () => configWith("twoFingerTap"),
        onTrigger,
      })
      mocks.taps.onTap!(points, ALONE)
      await new Promise((resolve) => setTimeout(resolve))
      return onTrigger.mock.calls.map(([{ block, text }]) => text?.textContent ?? block.id)
    }

    beforeEach(() => {
      document.body.innerHTML = `<nav id="menu"><p id="closed">Menu</p></nav>
        <article><a><h1 id="title">Night trains</h1></a><section><p id="one">One.</p><p id="two">Two.</p></section></article>`
      layOut({
        article: [20, 0, 360, 700],
        nav: [-300, 0, 300, 700],
        "#closed": [-300, 0, 300, 700],
        section: [20, 100, 360, 300],
        "#title": [20, 20, 360, 40],
        "#one": [20, 100, 360, 80],
        "#two": [20, 200, 360, 200],
      })
      mocks.blockAt.mockReturnValue(document.body)
      layOut({ body: [0, 0, 400, 800] })
      document.elementFromPoint = (x, y) =>
        [...document.querySelectorAll("p, h1")].find((element) => {
          const { left, right, top, bottom } = element.getBoundingClientRect()
          return x >= 0 && x >= left && x <= right && y >= top && y <= bottom
        }) ?? document.body
    })

    it.each([
      [
        "between two paragraphs",
        [
          { x: 100, y: 187 },
          { x: 180, y: 192 },
        ],
        ["one"],
      ],
      [
        "beside one, with a closed menu nearer",
        [
          { x: 9, y: 300 },
          { x: 8, y: 340 },
        ],
        ["two"],
      ],
      [
        "under a heading in a link",
        [
          { x: 100, y: 65 },
          { x: 180, y: 70 },
        ],
        ["title"],
      ],
      [
        "far from any",
        [
          { x: 100, y: 500 },
          { x: 180, y: 520 },
        ],
        [],
      ],
    ])("translates the nearest or nothing, never all: %s", async (_, points, translated) => {
      expect(await tap(points)).toEqual(translated)
    })

    it.each([
      ["before its paragraphs", 20, ["Loose start."]],
      ["between them", 60, ["Loose middle."]],
      ["in one of them", 40, ["one"]],
    ])("means only the text it is on, of a block's own %s", async (_, top, translated) => {
      document.body.innerHTML = `<div>Loose start.<p id="one">One.</p>Loose middle.<p id="two">Two.</p></div>`
      layOut({
        body: [0, 0, 400, 800],
        div: [20, 10, 360, 80],
        "#one": [20, 30, 360, 20],
        "#two": [20, 70, 360, 20],
      })
      const lines: Record<string, number> = { "Loose start.": 10, "Loose middle.": 50 }
      Object.defineProperty(Range.prototype, "getClientRects", {
        configurable: true,
        value(this: Range) {
          return [new DOMRect(20, lines[this.startContainer.textContent!], 80, 20)]
        },
      })
      onTestFinished(() => {
        Reflect.deleteProperty(Range.prototype, "getClientRects")
      })
      const div = document.querySelector("div")!
      const pageHit = document.elementFromPoint.bind(document)
      document.elementFromPoint = (x, y) => {
        const hit = pageHit(x, y)
        return hit === document.body ? div : hit
      }
      const points = [
        { x: 200, y: top },
        { x: 280, y: top },
      ]
      expect(await tap(points)).toEqual(translated)
    })
  })

  it("follows a change made on the settings page while this page was behind it", async () => {
    const { onTrigger, change } = setUp("twoFingerTap")
    await vi.waitFor(() => expect(mocks.taps.takesDoubleTap!()).toBe(false))
    change("doubleTap")
    document.dispatchEvent(new Event("visibilitychange"))
    await vi.waitFor(() => expect(mocks.taps.takesDoubleTap!()).toBe(true))

    mocks.taps.onTap!([ON_PARAGRAPH, ON_PARAGRAPH], ALONE)
    mocks.taps.onDoubleTap!(ON_PARAGRAPH)
    await vi.waitFor(() => expect(onTrigger).toHaveBeenCalled())
    expect(onTrigger).toHaveBeenCalledOnce()
  })

  it("takes a double tap only where there is a paragraph", async () => {
    const { paragraph, onTrigger } = setUp("doubleTap")
    await vi.waitFor(() => expect(mocks.taps.takesDoubleTap!()).toBe(true))

    mocks.blockAt.mockReturnValue(null)
    expect(mocks.taps.onDoubleTap!(ON_PARAGRAPH)).toBe(false)
    mocks.blockAt.mockReturnValue(paragraph)
    expect(mocks.taps.onDoubleTap!(ON_PARAGRAPH)).toBe(true)
    await vi.waitFor(() => expect(onTrigger).toHaveBeenCalledOnce())
  })

  it("takes no double tap in annotation mode, where it marks two words", async () => {
    setUp("doubleTap")
    await vi.waitFor(() => expect(mocks.taps.takesDoubleTap!()).toBe(true))
    const end = markPagePanelOpen("annotationMode")
    expect(mocks.taps.takesDoubleTap!()).toBe(false)
    end()
    expect(mocks.taps.takesDoubleTap!()).toBe(true)
  })

  it("takes no double tap on a key with a digit or a sign, where nothing is translated", async () => {
    setUp("doubleTap")
    await vi.waitFor(() => expect(mocks.taps.takesDoubleTap!()).toBe(true))
    for (const key of ["5", "+", "›"]) {
      document.body.innerHTML = `<div>${key}</div>`
      mocks.blockAt.mockReturnValue(document.querySelector("div"))
      expect(mocks.taps.onDoubleTap!(ON_PARAGRAPH)).toBe(false)
    }
  })

  it.each([
    ["in an editor", `<div contenteditable="true"><p id="tapped">Dear team,</p></div>`],
    [
      "in a quote an editor keeps from changes",
      `<div contenteditable="true"><blockquote contenteditable="false" id="tapped">On Monday</blockquote></div>`,
    ],
    [
      "around an editor",
      `<p id="tapped">Reply: <span contenteditable="true">Dear team,</span></p>`,
    ],
  ])("leaves alone text %s, which goes out with what the reader writes", async (_, html) => {
    const { paragraph, onTrigger } = setUp("twoFingerTap")
    document.body.innerHTML = html
    const tapped = document.querySelector("#tapped")
    mocks.blockAt.mockImplementation((point) => (point === ON_PARAGRAPH ? paragraph : tapped))
    mocks.taps.onTap!([IN_MARGIN, IN_MARGIN], ALONE)
    mocks.taps.onTap!([ON_PARAGRAPH, ON_PARAGRAPH], ALONE)
    await vi.waitFor(() => expect(onTrigger).toHaveBeenCalled())
    expect(onTrigger.mock.calls.map(([{ block }]) => block)).toEqual([paragraph])
  })

  it.each([
    ["the gesture changes", "change"],
    ["page translation is turned off", "turnPageTranslationOff"],
  ] as const)("gives double taps back to a page in front once %s", async (_, turnOff) => {
    const page = setUp("doubleTap")
    await vi.waitFor(() => expect(mocks.taps.takesDoubleTap!()).toBe(true))
    page[turnOff]("twoFingerTap")
    await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, { changedAt: turnOff })
    await vi.waitFor(() => expect(mocks.taps.takesDoubleTap!()).toBe(false))
  })

  describe("two taps in a row", () => {
    const FINGERS = [ON_PARAGRAPH, ON_PARAGRAPH]
    const settle = async () => new Promise((resolve) => setTimeout(resolve))

    it("are the whole page's where that is its gesture, and one is the paragraph's", async () => {
      const { onTrigger } = setUp("twoFingerTap", "twoFingerDoubleTap")
      mocks.taps.onTap!(FINGERS, { isSecond: false, hasSecond: Promise.resolve(true) })
      mocks.taps.onTap!(FINGERS, { isSecond: true, hasSecond: Promise.resolve(false) })
      await settle()
      expect(onTrigger).not.toHaveBeenCalled()

      mocks.taps.onTap!(FINGERS, ALONE)
      await vi.waitFor(() => expect(onTrigger).toHaveBeenCalledOnce())
    })

    it("are two taps with any other gesture for the page, neither waiting for a next one", async () => {
      const { onTrigger } = setUp("twoFingerTap", "fourFingerTap")
      const hasSecond = new Promise<boolean>(() => {})
      mocks.taps.onTap!(FINGERS, { isSecond: false, hasSecond })
      await vi.waitFor(() => expect(onTrigger).toHaveBeenCalledOnce())
      mocks.taps.onTap!(FINGERS, { isSecond: true, hasSecond })
      await vi.waitFor(() => expect(onTrigger).toHaveBeenCalledTimes(2))
    })

    it("mean what was under the first, though the page has moved since", async () => {
      const { paragraph, onTrigger } = setUp("twoFingerTap", "twoFingerDoubleTap")
      let tell = (_hasSecond: boolean) => {}
      const hasSecond = new Promise<boolean>((resolve) => (tell = resolve))
      mocks.taps.onTap!(FINGERS, { isSecond: false, hasSecond })
      await settle()
      mocks.blockAt.mockReturnValue(document.querySelectorAll("p")[1]!)
      tell(false)
      await vi.waitFor(() => expect(onTrigger).toHaveBeenCalledOnce())
      expect(onTrigger.mock.calls[0]![0].block).toBe(paragraph)
    })
  })

  describe("on a picture", () => {
    const ON_PICTURE: Point = { x: 10, y: 200 }
    const openPictureMenu = vi.fn<(image: HTMLImageElement, point: Point) => void>()

    function setUpPicture(gesture: ParagraphGesture, areTranslated = true) {
      const page = setUp(gesture)
      const image = document.querySelector("article")!.appendChild(document.createElement("img"))
      setPictureActions({
        hotkeyPictureAt: () => null,
        toggleByHotkey: async () => false,
        tappedPictureAt: (point) => (areTranslated && point === ON_PICTURE ? image : null),
        openPictureMenu,
      })
      onTestFinished(() => setPictureActions(null))
      return { ...page, image }
    }

    it.each([
      ["both fingers on it", [ON_PICTURE, ON_PICTURE], "menu"],
      ["one on it and one in the margin", [IN_MARGIN, ON_PICTURE], "menu"],
      ["one on it and one on a text", [ON_PICTURE, ON_PARAGRAPH], "One."],
    ])("opens its menu or translates the text, with %s", async (_, fingers, done) => {
      const { onTrigger } = setUpPicture("twoFingerTap")
      mocks.taps.onTap!(fingers, ALONE)
      await vi.waitFor(() =>
        expect([
          ...openPictureMenu.mock.calls.map(() => "menu"),
          ...onTrigger.mock.calls.map(([{ block }]) => block.textContent),
        ]).toEqual([done]),
      )
    })

    it("means the text there where pictures aren't translated", async () => {
      const { paragraph, onTrigger } = setUpPicture("twoFingerTap", false)
      mocks.blockAt.mockReturnValue(paragraph)
      mocks.taps.onTap!([ON_PICTURE, ON_PICTURE], ALONE)
      await vi.waitFor(() => expect(onTrigger).toHaveBeenCalledOnce())
      expect(openPictureMenu).not.toHaveBeenCalled()
    })

    it("takes a double tap, which would zoom in, where that is the gesture", async () => {
      const { image } = setUpPicture("doubleTap")
      await vi.waitFor(() => expect(mocks.taps.takesDoubleTap!()).toBe(true))
      expect(mocks.taps.onDoubleTap!(ON_PICTURE)).toBe(true)
      await vi.waitFor(() =>
        expect(openPictureMenu).toHaveBeenCalledExactlyOnceWith(image, ON_PICTURE),
      )
    })
  })
})
