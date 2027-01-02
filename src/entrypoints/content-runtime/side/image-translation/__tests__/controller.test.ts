// @vitest-environment jsdom
import type { PictureGate } from "../gate"
import type { PictureAnswer } from "../run"
import type { Point } from "@/types/dom"
import type { ImageTranslationFailure } from "@/utils/image-translation/protocol"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { markPagePanelOpen } from "@/utils/page-panels"
import { PictureController } from "../controller"

const LAYOUT = vi.hoisted(() => ({
  angle: 0,
  bounds: { left: -40, right: 40, top: -10, bottom: 10 },
}))

/** The id of a text that can't be written in its place. */
const NO_ROOM = vi.hoisted(() => 99)

const {
  translateMock,
  trackMock,
  toastMock,
  planMock,
  placeMock,
  clickOnMock,
  holdsMock,
  pointerMock,
  buyableMock,
  showOriginalMock,
  pointAtMock,
  flashMock,
  inViewMock,
} = vi.hoisted(() => ({
  translateMock:
    vi.fn<
      (
        image: HTMLImageElement,
        kind: string,
        language: string,
        behind: readonly string[],
        signal: AbortSignal,
      ) => Promise<PictureAnswer>
    >(),
  trackMock: vi.fn<(event: Record<string, unknown>) => Promise<void>>(),
  toastMock: vi.fn<(toast: { id?: string }) => void>(),
  planMock: vi.fn<(fresh: boolean) => Promise<{ plan: string | null; askedAt: number } | null>>(),
  /** Where a point of the window is in a picture. */
  placeMock: vi.fn<(point: Point) => Point | null>(),
  clickOnMock: vi.fn<() => boolean>(),
  holdsMock: vi.fn<(image: HTMLImageElement, point: Point) => boolean>(),
  /** Where the gate last heard the pointer. */
  pointerMock: vi.fn<() => Point | null>(),
  /** Whether the account can buy credit. */
  buyableMock: vi.fn<() => Promise<boolean>>(),
  showOriginalMock: vi.fn<(original: boolean) => void>(),
  pointAtMock: vi.fn<(passage: object | null, isPicked: boolean) => void>(),
  flashMock: vi.fn<(passages: readonly object[]) => void>(),
  /** Whether the reader sees the picture. */
  inViewMock: vi.fn<() => boolean>(),
}))

vi.mock("../run", () => ({ translateImage: translateMock }))
vi.mock("@/utils/analytics", () => ({ trackFeatureUsed: trackMock }))
vi.mock("@/components/ui/base-ui/toast", () => ({ toastManager: { add: toastMock } }))
vi.mock("@/utils/credit-packs", () => ({ canBuyCreditPack: buyableMock }))
vi.mock("@/utils/hosted-ai/upgrade-plan", () => ({
  getBuiltInAiUpgradePlan: async () => ({ plan: "pro" }),
}))
vi.mock("../find-picture", () => ({
  isClickOn: clickOnMock,
  isOpaque: () => false,
  pickableAt: () => document.querySelector("img"),
}))
// jsdom has no layout and no canvas: what is over the picture is taken at its word.
vi.mock("../overlay", () => ({
  ImageOverlay: class {
    constructor(readonly image: HTMLImageElement) {}
    barSlot = document.createElement("div")
    passageMark = document.createElement("div")
    setResult = () => {}
    align = () => {}
    setBar = () => {}
    showOriginal = showOriginalMock
    markPassage = () => {}
    pointAt = pointAtMock
    flashPassages = flashMock
    get isInView() {
      return inViewMock()
    }
    followScroll = () => {}
    destroy = () => {}
    trail = () => false
    toPicture = placeMock
    holds = (point: Point) => holdsMock(this.image, point)
  },
}))
vi.mock("../render", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../render")>()),
  preparePicture: async (result: { type: string; texts?: { id: number }[] }) =>
    result.type === "redrawn"
      ? { kind: "advanced", bitmap: { close: () => {} } }
      : {
          kind: "standard",
          scale: 1,
          texts: result.texts,
          patches: [],
          layouts: new Map(result.texts!.map(({ id }) => [id, id === NO_ROOM ? null : LAYOUT])),
        },
}))

const TEXT = {
  id: 0,
  cx: 100,
  cy: 100,
  width: 80,
  height: 20,
  angle: 0,
  source: "Hi",
  text: "你好",
}
const STANDARD = { type: "translated", width: 400, height: 300, texts: [TEXT], patches: [] }
const REDRAWN = { type: "redrawn", width: 400, height: 300 }
/** Only what the controller reads of a result. */
const answered = (result: object) => ({ result }) as PictureAnswer

/** A canvas of one pixel, which takes opaque colours. */
class Pixel {
  fillStyle = ""
  private data: number[] = []
  getContext = () => this
  fillRect = () => {
    this.data = this.fillStyle.match(/\d+/g)!.map(Number)
  }
  getImageData = () => ({ data: Uint8ClampedArray.from(this.data) })
}

/** A translation on its way, for the test to end. */
function underWay() {
  const { promise, resolve } = Promise.withResolvers<PictureAnswer>()
  translateMock.mockReturnValueOnce(promise)
  return {
    answer: (result: object) => resolve(answered(result)),
    fail: (failure: ImageTranslationFailure) => resolve({ failure }),
  }
}

let controller: PictureController

function newController(): PictureController {
  const gate = { askPlan: planMock, getPointer: pointerMock }
  const made = new PictureController(gate as unknown as PictureGate)
  made.gateChanged(DEFAULT_CONFIG, true)
  return made
}

function addPicture(src = "https://site.example/a.png", size = [800, 600]): HTMLImageElement {
  const image = document.createElement("img")
  image.src = src
  Object.defineProperties(image, {
    naturalWidth: { value: size[0] },
    naturalHeight: { value: size[1] },
    complete: { value: true },
  })
  document.body.append(image)
  return image
}

const bar = () => controller.getSnapshot().pictures[0]?.bar ?? null
const settle = () => vi.waitFor(() => expect(bar()?.type).not.toBe("working"))
const started = (times = 1) => vi.waitFor(() => expect(translateMock).toHaveBeenCalledTimes(times))
/** Everything promised by now, and what that promises. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  document.body.replaceChildren()
  document.elementsFromPoint = () => []
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal("ResizeObserver", IntersectionObserver)
  vi.stubGlobal("OffscreenCanvas", Pixel)
  translateMock.mockReset()
  trackMock.mockReset().mockResolvedValue()
  toastMock.mockReset()
  clickOnMock.mockReset().mockReturnValue(true)
  placeMock.mockReset().mockImplementation((point) => point)
  holdsMock.mockReset().mockReturnValue(true)
  pointerMock.mockReset().mockReturnValue(null)
  buyableMock.mockReset().mockResolvedValue(true)
  pointAtMock.mockReset()
  flashMock.mockReset()
  inViewMock.mockReset().mockReturnValue(true)
  planMock.mockReset().mockImplementation(async () => ({ plan: "ultra", askedAt: Date.now() }))
  controller = newController()
})

afterEach(() => {
  controller.gateChanged(null, false)
  document.body.removeAttribute("style")
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, "elementsFromPoint")
  vi.unstubAllGlobals()
})

describe("a translation on its way", () => {
  it("means nothing any more once it is cancelled", async () => {
    const run = underWay()
    controller.start(addPicture(), "standard", "context_menu")
    await started()
    const signal = translateMock.mock.calls[0]![4]
    controller.cancel(controller.getSnapshot().pictures[0]!.id)
    expect(signal.aborted).toBe(true)

    run.answer(STANDARD)
    await flush()
    expect(bar()?.type).not.toBe("done")
    expect(trackMock).not.toHaveBeenCalled()
  })

  it("gives way to the other kind, whichever of them answers last", async () => {
    const [first, second] = [underWay(), underWay()]
    const image = addPicture()
    controller.start(image, "standard", "context_menu")
    await started()
    controller.start(image, "advanced", "context_menu")
    await started(2)
    expect(translateMock.mock.calls[0]![4].aborted).toBe(true)

    second.answer(REDRAWN)
    await settle()
    first.answer(STANDARD)
    await flush()
    expect(bar()).toEqual({ type: "done", kind: "advanced" })
  })

  it("isn't laid over another picture the element shows by then", async () => {
    const run = underWay()
    const image = addPicture()
    controller.start(image, "standard", "context_menu")
    await started()
    image.src = "https://site.example/b.png"
    await vi.waitFor(() => expect(controller.getSnapshot().pictures).toEqual([]))
    run.answer(STANDARD)
    await flush()
    expect(controller.getSnapshot().pictures).toEqual([])
  })

  it("leaves the translation there is until the other kind is in, or fails", async () => {
    translateMock.mockResolvedValueOnce(answered(STANDARD))
    const image = addPicture()
    controller.start(image, "standard", "context_menu")
    await settle()
    const run = underWay()
    controller.start(image, "advanced", "context_menu")
    await started(2)
    run.fail({ kind: "refused" })
    await vi.waitFor(() => expect(bar()?.type).toBe("note"))
    controller.restore(controller.getSnapshot().pictures[0]!.id)
    expect(bar()).toEqual({ type: "done", kind: "standard" })
  })
})

describe("the original of a translated picture", () => {
  const original = () => controller.getSnapshot().pictures[0]!.original
  const id = () => controller.getSnapshot().pictures[0]!.id

  it.each([
    ["the kind that was there", "standard", 1],
    ["the other kind", "advanced", 2],
  ] as const)("gives way to %s, picked in the bar", async (_, kind, times) => {
    translateMock.mockResolvedValueOnce(answered(STANDARD))
    translateMock.mockResolvedValueOnce(answered(REDRAWN))
    controller.start(addPicture(), "standard", "context_menu")
    await settle()
    controller.keepOriginal(id(), true)
    expect(original()).toBe("kept")
    expect(showOriginalMock).toHaveBeenLastCalledWith(true)

    controller.startById(id(), kind)
    await settle()
    expect(bar()).toEqual({ type: "done", kind })
    expect(original()).toBeNull()
    expect(showOriginalMock).toHaveBeenLastCalledWith(false)
    expect(translateMock).toHaveBeenCalledTimes(times)
  })

  it("stays while a translation comes in with the shortcut held", async () => {
    const run = underWay()
    controller.start(addPicture(), "standard", "context_menu")
    await started()
    controller.holdOriginals(true)
    run.answer(STANDARD)
    await settle()
    expect(original()).toBe("held")
    expect(showOriginalMock).toHaveBeenLastCalledWith(true)

    controller.holdOriginals(false)
    expect(original()).toBeNull()
    expect(showOriginalMock).toHaveBeenLastCalledWith(false)
  })

  it("is there to compare with while the other kind is made, and after that failed", async () => {
    const isTranslated = () => controller.getSnapshot().isTranslated
    const [standard, advanced] = [underWay(), underWay()]
    controller.start(addPicture(), "standard", "context_menu")
    await started()
    expect(isTranslated()).toBe(false)
    standard.answer(STANDARD)
    await settle()
    expect(isTranslated()).toBe(true)

    controller.startById(id(), "advanced")
    expect(bar()?.type).toBe("working")
    expect(isTranslated()).toBe(true)
    advanced.fail({ kind: "failed" })
    await settle()
    expect(bar()?.type).toBe("note")
    expect(isTranslated()).toBe(true)

    // The first × closes the note, and the next one takes the translation away.
    controller.restore(id())
    expect(isTranslated()).toBe(true)
    controller.restore(id())
    expect(isTranslated()).toBe(false)
  })

  it("has no passages to click", async () => {
    translateMock.mockResolvedValueOnce(answered(STANDARD))
    controller.start(addPicture(), "standard", "context_menu")
    await settle()
    const click = () =>
      document.body.dispatchEvent(
        new MouseEvent("click", { bubbles: true, clientX: 100, clientY: 100, detail: 1 }),
      )
    controller.keepOriginal(id(), true)
    click()
    expect(controller.getSnapshot().card).toBeNull()
    controller.keepOriginal(id(), false)
    click()
    expect(controller.getSnapshot().card).not.toBeNull()
  })
})

describe("a kind the reader has seen", () => {
  it("comes back without being asked for again", async () => {
    translateMock.mockResolvedValueOnce(answered(STANDARD))
    translateMock.mockResolvedValueOnce(answered(REDRAWN))
    const image = addPicture()
    for (const kind of ["standard", "advanced", "standard", "advanced"] as const) {
      controller.start(image, kind, "context_menu")
      await vi.waitFor(() => expect(bar()).toEqual({ type: "done", kind }))
    }
    expect(translateMock).toHaveBeenCalledTimes(2)
  })

  it.each([
    [
      "is asked for again on a page that went dark, where that shows through",
      true,
      "rgb(13, 17, 23)",
      2,
    ],
    ["is not where nothing shows through", false, "rgb(13, 17, 23)", 1],
    // Each of them would be charged.
    ["is not on a card whose colour is another under the pointer", true, "rgb(229, 231, 235)", 1],
  ])("%s", async (_name, isSeeThrough, now, times) => {
    translateMock.mockResolvedValue({ ...answered(STANDARD), isSeeThrough })
    const image = addPicture()
    for (const color of ["rgb(255, 255, 255)", now]) {
      document.body.style.backgroundColor = color
      controller.start(image, "standard", "context_menu")
      await vi.waitFor(() => expect(bar()?.type).toBe("done"))
      controller.restore(controller.getSnapshot().pictures[0]!.id)
    }
    expect(translateMock).toHaveBeenCalledTimes(times)
    expect(translateMock.mock.calls.map((call) => call[3])).toEqual(
      [["rgb(255, 255, 255)"], [now]].slice(0, times),
    )
  })
})

describe("what comes of a failure", () => {
  const note = (name: string, action: string | null = null) => ({
    type: "note",
    note: name,
    action,
  })

  it.each([
    [{ kind: "unsupported" }, note("unsupported"), "unsupported"],
    [{ kind: "refused" }, note("refused"), "refused"],
    [{ kind: "unreadable", reason: "refused", status: 403 }, note("unreadable"), "unreadable"],
    [
      { kind: "unreadable", reason: "unreachable", status: 503 },
      note("failed", "retry"),
      "network",
    ],
    [{ kind: "unreadable", reason: "unusable", status: null }, note("unsupported"), "unsupported"],
    [{ kind: "busy" }, note("failed", "retry"), "rate_limited"],
    [{ kind: "timeout" }, note("failed", "retry"), "timeout"],
    [{ kind: "failed" }, note("failed", "retry"), "provider_error"],
  ] as const)("$0.kind $0.reason", async (failure, expected, reason) => {
    translateMock.mockResolvedValueOnce({ failure })
    controller.start(addPicture(), "standard", "context_menu")
    await settle()
    expect(bar()).toEqual(expected)
    expect(trackMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        outcome: "failure",
        failure_reason: reason,
        surface: "context_menu",
        translation_kind: "standard",
      }),
    )
  })

  it("opens a dialog for what the plan lacks, and for pages and credit that ran out", async () => {
    const quota = {
      plan: "pro",
      limitPages: 1200,
      remainingPages: 0,
      pages: 1,
      resetAt: null,
    } as const
    for (const [failure, dialog] of [
      [{ kind: "signedOut" }, { kind: "upgrade", translation: "standard", plan: null }],
      [
        { kind: "plan", requiredPlan: "pro" },
        { kind: "upgrade", translation: "standard", plan: "free" },
      ],
      [
        { kind: "quota", data: quota },
        { kind: "quota", plan: "pro", short: null },
      ],
      [
        { kind: "credit", resetAt: null },
        { kind: "credit", plan: "pro", creditPack: true },
      ],
    ] as const) {
      controller = newController()
      translateMock.mockResolvedValueOnce({ failure })
      controller.start(addPicture(), "standard", "context_menu")
      await vi.waitFor(() => expect(controller.getSnapshot().dialog).toMatchObject(dialog))
      controller.gateChanged(null, false)
    }
  })

  it("takes everything off the page once the account is out of the beta", async () => {
    translateMock.mockResolvedValueOnce(answered(STANDARD))
    controller.start(addPicture(), "standard", "context_menu")
    await settle()
    translateMock.mockResolvedValueOnce({ failure: { kind: "restricted" } })
    controller.start(addPicture("https://site.example/b.png"), "standard", "context_menu")
    await vi.waitFor(() => expect(controller.getSnapshot().pictures).toEqual([]))
  })
})

describe("what is known before anything is sent", () => {
  it("asks nothing of the API for a kind the plan lacks", async () => {
    for (const [plan, kind] of [
      [null, "standard"],
      ["free", "standard"],
      ["pro", "advanced"],
    ] as const) {
      planMock.mockImplementation(async () => ({ plan, askedAt: Date.now() }))
      controller = newController()
      controller.start(addPicture(), kind, "picture_buttons")
      await vi.waitFor(() =>
        expect(controller.getSnapshot().dialog).toEqual({
          kind: "upgrade",
          translation: kind,
          plan,
        }),
      )
      controller.gateChanged(null, false)
    }
    expect(translateMock).not.toHaveBeenCalled()
  })

  it("offers Pro's own kind to whoever the server says lacks Ultra, whatever was known", async () => {
    for (const [known, now, plan] of [
      ["ultra", "pro", "pro"],
      ["ultra", "free", "free"],
      // The plan can't be told, before or after.
      [undefined, undefined, "pro"],
    ] as const) {
      const answer = (is: string | undefined) =>
        is === undefined ? null : { plan: is, askedAt: Date.now() }
      planMock.mockReset().mockImplementation(async (fresh) => answer(fresh ? now : known))
      controller = newController()
      translateMock.mockResolvedValueOnce({ failure: { kind: "plan", requiredPlan: "ultra" } })
      controller.start(addPicture(), "advanced", "context_menu")
      await vi.waitFor(() =>
        expect(controller.getSnapshot().dialog).toMatchObject({ kind: "upgrade", plan }),
      )
      controller.gateChanged(null, false)
    }
  })

  it("asks again for a plan that wasn't enough a while ago", async () => {
    planMock.mockResolvedValueOnce({ plan: "free", askedAt: Date.now() - 120_000 })
    planMock.mockResolvedValueOnce({ plan: "pro", askedAt: Date.now() })
    translateMock.mockResolvedValueOnce(answered(STANDARD))
    controller.start(addPicture(), "standard", "picture_buttons")
    await vi.waitFor(() => expect(bar()?.type).toBe("done"))
    expect(planMock.mock.calls).toEqual([[false], [true]])
  })

  it("offers the standard kind for a picture too long to draw again", async () => {
    controller.start(addPicture(undefined, [300, 901]), "advanced", "picture_buttons")
    await settle()
    expect(bar()).toEqual({ type: "note", note: "tooLong", action: "standard" })
    expect(translateMock).not.toHaveBeenCalled()
  })
})

describe("a click on a translated picture", () => {
  const siteClick = vi.fn<() => void>()

  function click(x: number, y: number, init: MouseEventInit = {}): MouseEvent {
    const event = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      detail: 1,
      ...init,
    })
    document.querySelector("img")!.dispatchEvent(event)
    return event
  }

  beforeEach(async () => {
    siteClick.mockReset()
    translateMock.mockResolvedValueOnce(answered(STANDARD))
    const image = addPicture()
    image.addEventListener("click", siteClick)
    controller.start(image, "standard", "context_menu")
    await settle()
  })

  it("is ours on a passage, whose original shows until it is clicked again", () => {
    expect(click(100, 100).defaultPrevented).toBe(true)
    expect(siteClick).not.toHaveBeenCalled()
    expect(controller.getSnapshot().card?.picked).toMatchObject({ source: "Hi" })
    click(100, 100)
    expect(controller.getSnapshot().card).toBeNull()
  })

  it.each([
    ["beside every passage", 300, 200, {}],
    ["with a key held", 100, 100, { metaKey: true }],
    ["made by a key or a script", 100, 100, { detail: 0 }],
  ])("stays the site's %s", (_name, x, y, init) => {
    expect(click(x, y, init).defaultPrevented).toBe(false)
    expect(siteClick).toHaveBeenCalledOnce()
    expect(controller.getSnapshot().card).toBeNull()
  })

  it.each([
    ["mouse", 30, false],
    ["mouse", 3, true],
    // A finger that moves scrolls; a click there is a tap, which Firefox moves to a link nearby.
    ["touch", 30, true],
  ])("with a %s that moved by %i while down", (pointerType, moved, isOurs) => {
    const at = { bubbles: true, clientY: 100, pointerType }
    window.dispatchEvent(new PointerEvent("pointerdown", { ...at, clientX: 100 - moved }))
    window.dispatchEvent(new PointerEvent("pointerup", { ...at, clientX: 100 }))
    const event = new PointerEvent("click", { ...at, clientX: 100, detail: 1, cancelable: true })
    document.querySelector("img")!.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(isOurs)
    expect(controller.getSnapshot().card !== null).toBe(isOurs)
  })

  it("is one click with the press that closed the original already", () => {
    const at = { clientX: 100, clientY: 100 }
    const press = () => window.dispatchEvent(new PointerEvent("pointerdown", at))
    const isOpen = () => controller.getSnapshot().card !== null
    press()
    click(100, 100)
    expect(isOpen()).toBe(true)
    // As the popover does at a finger's press outside it.
    press()
    controller.closeCard()
    click(100, 100)
    expect(isOpen()).toBe(false)
    press()
    click(100, 100)
    expect(isOpen()).toBe(true)
    // Closed by a press elsewhere, it is opened by the next one on it.
    press()
    controller.closeCard()
    press()
    click(100, 100)
    expect(isOpen()).toBe(true)
  })

  it("picks the picture while the reader picks one", () => {
    controller.togglePicking("popup")
    click(100, 100)
    expect(controller.getSnapshot()).toMatchObject({ picking: false, card: null })
  })

  it("leaves Escape to what it opened, before the site hears of it", () => {
    const siteKey = vi.fn<() => void>()
    document.addEventListener("keydown", siteKey)
    const press = () => {
      const init = { key: "Escape", bubbles: true, cancelable: true }
      document.body.dispatchEvent(new KeyboardEvent("keydown", init))
    }
    click(100, 100)
    press()
    expect(controller.getSnapshot().card).toBeNull()
    expect(siteKey).not.toHaveBeenCalled()
    press()
    expect(siteKey).toHaveBeenCalledOnce()
    document.removeEventListener("keydown", siteKey)
  })

  it("stays the site's on something it has over the picture", () => {
    clickOnMock.mockReturnValue(false)
    expect(click(100, 100).defaultPrevented).toBe(false)
    expect(siteClick).toHaveBeenCalledOnce()
  })
})

describe("the pointer on a translated picture", () => {
  /** What shows a hand now. */
  const hands = new Set<Element>()
  let image: HTMLImageElement

  const point = (x: number, y: number) =>
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: y }))
  const isFramed = () => pointAtMock.mock.lastCall![0] !== null

  beforeEach(async () => {
    hands.clear()
    Element.prototype.animate = function (this: Element) {
      hands.add(this)
      return { cancel: () => hands.delete(this) } as unknown as Animation
    }
    translateMock.mockResolvedValueOnce(answered(STANDARD))
    image = addPicture()
    document.elementsFromPoint = () => [image, document.body]
    controller.start(image, "standard", "context_menu")
    await settle()
  })

  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, "animate")
  })

  it("shows a hand and a frame just where a click opens the original", () => {
    point(100, 100)
    expect([isFramed(), [...hands]]).toEqual([true, [image]])
    point(300, 200)
    expect([isFramed(), hands.size]).toEqual([false, 0])

    clickOnMock.mockReturnValue(false)
    point(100, 100)
    expect([isFramed(), hands.size]).toEqual([false, 0])
  })

  it("shows neither while the original does, nor while the reader picks a picture", () => {
    point(100, 100)
    controller.holdOriginals(true)
    expect([isFramed(), hands.size]).toEqual([false, 0])
    controller.holdOriginals(false)
    expect([isFramed(), hands.size]).toEqual([true, 1])
    controller.togglePicking("popup")
    expect([isFramed(), hands.size]).toEqual([false, 0])
  })

  it("has the hand on what the site has on top there, and on nothing else", () => {
    point(100, 100)
    const link = document.createElement("a")
    document.body.append(link)
    document.elementsFromPoint = () => [link, image, document.body]
    point(101, 100)
    expect([...hands]).toEqual([link])
  })

  const leaveFor = (relatedTarget: Element | null, clientX: number, clientY: number) =>
    window.dispatchEvent(new PointerEvent("pointerout", { relatedTarget, clientX, clientY }))

  // No move is heard from there, nor what is in a closed shadow tree.
  it.each([
    ["another window, over this one", null, 100, 100],
    ["a frame", document.createElement("iframe"), 300, 200],
    ["a frame in a shadow tree", document.createElement("div"), 300, 200],
  ])("leaves no frame as it goes into %s", (_name, relatedTarget, x, y) => {
    point(100, 100)
    expect(isFramed()).toBe(true)
    leaveFor(relatedTarget, x, y)
    expect([isFramed(), hands.size]).toEqual([false, 0])
  })

  it("has a frame on what the page moves under it", () => {
    point(300, 200)
    leaveFor(image, 100, 100)
    expect([isFramed(), hands.size]).toEqual([true, 1])
  })

  it("leaves no hand on the site's picture once its translation is taken off", () => {
    point(100, 100)
    controller.restore(controller.getSnapshot().pictures[0]!.id)
    expect(hands.size).toBe(0)
  })
})

describe("the passages light up", () => {
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))

  it("once, when the reader gets to see the translation", async () => {
    inViewMock.mockReturnValue(false)
    translateMock.mockResolvedValueOnce(answered(STANDARD))
    controller.start(addPicture(), "standard", "context_menu")
    await settle()
    await frame()
    expect(flashMock).not.toHaveBeenCalled()

    inViewMock.mockReturnValue(true)
    for (let i = 0; i < 2; i++) {
      document.dispatchEvent(new Event("scroll"))
      await frame()
    }
    expect(flashMock).toHaveBeenCalledOnce()
    expect(flashMock.mock.lastCall![0]).toHaveLength(1)
  })

  it("after the reader let go of the key that shows the originals", async () => {
    controller.holdOriginals(true)
    translateMock.mockResolvedValueOnce(answered(STANDARD))
    controller.start(addPicture(), "standard", "context_menu")
    await settle()
    await frame()
    expect(flashMock).not.toHaveBeenCalled()

    controller.holdOriginals(false)
    document.dispatchEvent(new Event("scroll"))
    await frame()
    expect(flashMock).toHaveBeenCalledOnce()
  })

  it("but not on a picture that was drawn again, which has none", async () => {
    translateMock.mockResolvedValueOnce(answered(REDRAWN))
    controller.start(addPicture(), "advanced", "context_menu")
    await settle()
    await frame()
    expect(flashMock).not.toHaveBeenCalled()
  })
})

it("gives the page back once a translation starts while the reader picks a picture", async () => {
  const siteClick = vi.fn<() => void>()
  document.body.addEventListener("click", siteClick)
  controller.togglePicking("popup")
  translateMock.mockResolvedValueOnce(answered(STANDARD))
  controller.start(addPicture(), "standard", "picture_buttons")
  expect(controller.getSnapshot().picking).toBe(false)
  document.body.click()
  expect(siteClick).toHaveBeenCalledOnce()
  document.body.removeEventListener("click", siteClick)
  await settle()
})

it("counts a picture the reader picked as that, though the buttons were on it already", async () => {
  const image = addPicture()
  controller.togglePicking("floating_button")
  controller.offer(image, "picture_buttons")
  image.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }))
  translateMock.mockResolvedValueOnce(answered(STANDARD))
  controller.startById(controller.getSnapshot().pictures[0]!.id, "standard")
  await settle()
  expect(trackMock).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ surface: "floating_button" }),
  )
})

it("goes by where the pointer is now, not where it left the last picture", async () => {
  const [first, second] = [addPicture(), addPicture("https://site.example/b.png")]
  holdsMock.mockImplementation((image, { x }) => x === (image === first ? 1 : 2))
  const point = (x: number) => {
    pointerMock.mockReturnValue({ x, y: 0 })
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: x }))
  }
  const scroll = () => document.dispatchEvent(new Event("scroll"))
  point(1)
  controller.offer(first, "picture_buttons")
  expect(bar()?.type).toBe("offer")
  point(3)
  expect(bar()).toBeNull()

  point(2)
  controller.offer(second, "picture_buttons")
  scroll()
  expect(bar()?.type).toBe("offer")
  // The page moved it from under the pointer.
  holdsMock.mockReturnValue(false)
  scroll()
  expect(bar()).toBeNull()
})

/** jsdom knows no modal dialogs; an element in full screen is above the page too. */
function addHolder() {
  const holder = document.createElement("div")
  const fullscreen = vi.fn<() => Element | null>(() => holder)
  Object.defineProperty(document, "fullscreenElement", { get: fullscreen, configurable: true })
  document.body.append(holder)
  return { holder, fullscreen }
}

// Under it, the × of the hint is out of reach, and a phone has no Escape.
it("has the way out of picking over what the site opens meanwhile", async () => {
  controller.togglePicking("popup")
  expect(controller.getSnapshot().surface?.holder).toBeNull()
  const { holder } = addHolder()
  const inside = document.createElement("div")
  holder.attachShadow({ mode: "open" }).append(inside)
  document.elementsFromPoint = () => [controller.getSnapshot().surface!.root, holder]
  holder.shadowRoot!.elementsFromPoint = () => [inside, holder]
  await vi.waitFor(() => expect(controller.getSnapshot().surface?.holder).toBe(holder))
  Reflect.deleteProperty(document, "fullscreenElement")
})

it("has a button's hint where the site shows the picture again", async () => {
  const { holder, fullscreen } = addHolder()
  const image = addPicture()
  holder.append(image)
  controller.offer(image, "picture_buttons")
  fullscreen.mockReturnValue(null)
  await vi.waitFor(() => expect(controller.getSnapshot().surface?.holder).toBeNull())
  fullscreen.mockReturnValue(holder)
  controller.barEntered(controller.getSnapshot().pictures[0]!.id)
  expect(controller.getSnapshot().surface?.holder).toBe(holder)
  Reflect.deleteProperty(document, "fullscreenElement")
})

it("leaves no list or original behind as what is drawn goes somewhere else", async () => {
  const { holder } = addHolder()
  const [inHolder, onPage] = [addPicture(), addPicture("https://site.example/b.png")]
  holder.append(inHolder)
  translateMock.mockResolvedValueOnce(answered(STANDARD))
  controller.start(inHolder, "standard", "context_menu")
  await settle()
  controller.toggleList(controller.getSnapshot().pictures[0]!.id)
  expect(controller.getSnapshot()).toMatchObject({ surface: { holder }, list: { slot: {} } })
  controller.offer(onPage, "picture_buttons")
  expect(controller.getSnapshot()).toMatchObject({
    surface: { holder: null },
    list: null,
    card: null,
  })
  Reflect.deleteProperty(document, "fullscreenElement")
})

it.each([
  { name: "opens the list by itself where nothing fits on the picture", isPhone: true, open: null },
  {
    name: "leaves closed what would cover a panel on a phone",
    isPhone: true,
    open: "selectionToolbar",
  },
  {
    name: "opens it with the toolbar there on a computer",
    isPhone: false,
    open: "selectionToolbar",
  },
] as const)("$name", async ({ isPhone, open }) => {
  if (isPhone) {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0",
    )
  }
  const close = open && markPagePanelOpen(open)
  translateMock.mockResolvedValueOnce(answered({ ...STANDARD, texts: [{ ...TEXT, id: NO_ROOM }] }))
  controller.start(addPicture(), "standard", "context_menu")
  await settle()
  const isTaken = isPhone && open !== null
  expect(controller.getSnapshot().list === null).toBe(isTaken)
  close?.()

  if (isTaken) controller.toggleList(controller.getSnapshot().pictures[0]!.id)
  expect(controller.getSnapshot().list).not.toBeNull()
})

it.each([
  ["ar", "rtl"],
  ["en", "ltr"],
] as const)("says which way its translations into %s run", async (targetCode, dir) => {
  const language = { ...DEFAULT_CONFIG.language, targetCode }
  controller.gateChanged({ ...DEFAULT_CONFIG, language }, true)
  translateMock.mockResolvedValueOnce(answered(STANDARD))
  controller.start(addPicture(), "standard", "context_menu")
  await settle()
  controller.toggleList(controller.getSnapshot().pictures[0]!.id)
  expect(controller.getSnapshot().list).toMatchObject({ texts: [TEXT], dir })
})

it("has a place for a dialog that comes after everything was taken off the page", async () => {
  const { promise, resolve } = Promise.withResolvers<boolean>()
  buyableMock.mockReturnValueOnce(promise)
  translateMock.mockResolvedValueOnce({ failure: { kind: "credit", resetAt: null } })
  controller.start(addPicture(), "standard", "context_menu")
  await vi.waitFor(() => expect(buyableMock).toHaveBeenCalled())
  const language = { ...DEFAULT_CONFIG.language, targetCode: "fr" } as const
  controller.gateChanged({ ...DEFAULT_CONFIG, language }, true)
  expect(controller.getSnapshot().surface).toBeNull()
  resolve(true)
  await vi.waitFor(() => expect(controller.getSnapshot().dialog?.kind).toBe("credit"))
  expect(controller.getSnapshot().surface).not.toBeNull()
})

it("draws in what the browser shows above the page, for as long as it does", async () => {
  const { holder, fullscreen } = addHolder()
  planMock.mockResolvedValue({ plan: "free", askedAt: Date.now() })
  const image = addPicture()
  holder.append(image)
  controller.start(image, "standard", "context_menu")
  await vi.waitFor(() => expect(controller.getSnapshot().dialog?.kind).toBe("upgrade"))
  expect(controller.getSnapshot().surface?.holder).toBe(holder)
  expect(holder.querySelector("read-frog-picture-ui")).not.toBeNull()

  fullscreen.mockReturnValue(null)
  await vi.waitFor(() => expect(controller.getSnapshot().surface!.holder).toBeNull())
  expect(holder.querySelector("read-frog-picture-ui")).toBeNull()
  expect(controller.getSnapshot().dialog?.kind).toBe("upgrade")
  Reflect.deleteProperty(document, "fullscreenElement")
})
