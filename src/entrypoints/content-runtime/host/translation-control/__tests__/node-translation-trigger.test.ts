// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SELECTION_SHORTCUT_CLAIMED_EVENT } from "@/utils/constants/selection"
import { registerNodeTranslationTriggerListeners } from "../node-translation-trigger"

const mocks = vi.hoisted(() => {
  // The block under the pointer, labelled with where it was found.
  const blockAt = (point: { x: number; y: number }) => {
    const block = document.createElement("p")
    block.dataset.point = `${point.x},${point.y}`
    return block
  }
  return {
    blockAt,
    findNearestAncestorBlockNodeAt: vi.fn<(point: { x: number; y: number }) => Element | null>(),
  }
})

vi.mock("@/utils/host/dom/find", () => ({
  findNearestAncestorBlockNodeAt: mocks.findNearestAncestorBlockNodeAt,
}))

const { blockAt } = mocks

function createConfig(
  hotkey: Config["pageTranslation"]["node"]["hotkey"],
  shortcut = "Alt+Q",
): Config {
  return {
    pageTranslation: {
      node: {
        enabled: true,
        hotkey,
        shortcut,
      },
    },
  } as Config
}

function dispatchKeyboardEvent(
  type: "keydown" | "keyup",
  key: string,
  init: KeyboardEventInit = {},
  target: EventTarget = document,
) {
  const event = new KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}

async function flushMicrotasks() {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

// Alt+Q as macOS sends it: Option turns the Q into "œ". The Alt keydown's
// config read settles before Q goes down, as it does for a person typing.
async function pressAltQ(target: EventTarget = document, init: KeyboardEventInit = {}) {
  dispatchKeyboardEvent("keydown", "Alt", { code: "AltLeft", altKey: true }, target)
  await flushMicrotasks()
  return dispatchKeyboardEvent("keydown", "œ", { code: "KeyQ", altKey: true, ...init }, target)
}

function dispatchMouseEvent(
  type: "mousemove" | "mouseover" | "mousedown" | "mouseup",
  init: MouseEventInit,
  target: EventTarget = document,
) {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, ...init }))
}

// A click as a browser sends it: pointerdown first, and no mousedown or mouseup
// when the page cancels the pointerdown.
function click(target: EventTarget, init: MouseEventInit = {}) {
  const pointerdown = new PointerEvent("pointerdown", { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(pointerdown)
  if (pointerdown.defaultPrevented) return
  dispatchMouseEvent("mousedown", init, target)
  dispatchMouseEvent("mouseup", init, target)
}

function createPreview(framedBlock: Element | null = null) {
  return {
    show: vi.fn<(point: { x: number; y: number }, config: Config) => void>(),
    hide: vi.fn<() => Element | null>(() => framedBlock),
  }
}

describe("registerNodeTranslationTriggerListeners", () => {
  let teardown: (() => void) | null = null

  beforeEach(() => {
    mocks.findNearestAncestorBlockNodeAt.mockImplementation((point) => blockAt(point))
  })

  afterEach(() => {
    teardown?.()
    teardown = null
    document.body.innerHTML = ""
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("triggers backtick node translation at the latest mouse position", async () => {
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const getConfig = vi.fn<(...args: any[]) => any>(() =>
      Promise.resolve(createConfig("backtick")),
    )

    teardown = registerNodeTranslationTriggerListeners({
      getConfig,
      onTrigger,
    })

    dispatchMouseEvent("mousemove", { clientX: 50, clientY: 60 })
    dispatchKeyboardEvent("keydown", "`")
    await vi.waitFor(() => {
      expect(getConfig).toHaveBeenCalledTimes(1)
    })
    dispatchKeyboardEvent("keyup", "`")

    await vi.waitFor(() => {
      expect(onTrigger).toHaveBeenCalledWith(
        blockAt({ x: 50, y: 60 }),
        expect.objectContaining({
          pageTranslation: expect.objectContaining({
            node: expect.objectContaining({ hotkey: "backtick" }),
          }),
        }),
      )
    })
  })

  it("goes by where the pointer came to rest, right after its last move", async () => {
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const getConfig = vi.fn<(...args: any[]) => any>(async () => createConfig("backtick"))
    teardown = registerNodeTranslationTriggerListeners({ getConfig, onTrigger })

    for (const clientX of [50, 90, 110, 112]) {
      dispatchMouseEvent("mousemove", { clientX, clientY: 60 })
    }
    dispatchKeyboardEvent("keydown", "`")
    await vi.waitFor(() => expect(getConfig).toHaveBeenCalledOnce())
    dispatchKeyboardEvent("keyup", "`")
    await vi.waitFor(() => expect(onTrigger.mock.calls[0]?.[0]).toEqual(blockAt({ x: 112, y: 60 })))
  })

  it("triggers node translation at the latest mouseover position", async () => {
    const onTrigger = vi.fn<(...args: any[]) => any>()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    dispatchKeyboardEvent("keydown", "Control")
    await Promise.resolve()
    dispatchKeyboardEvent("keyup", "Control")

    await vi.waitFor(() => {
      expect(onTrigger).toHaveBeenCalledWith(
        blockAt({ x: 70, y: 80 }),
        expect.objectContaining({
          pageTranslation: expect.objectContaining({
            node: expect.objectContaining({ hotkey: "control" }),
          }),
        }),
      )
    })
  })

  it("falls back to the hovered element center when no mouse position was recorded", async () => {
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const hovered = document.createElement("p")
    document.body.append(hovered)
    vi.spyOn(hovered, "getBoundingClientRect").mockReturnValue({
      left: 20,
      top: 30,
      width: 100,
      height: 40,
      right: 120,
      bottom: 70,
      x: 20,
      y: 30,
      toJSON: () => ({}),
    })
    vi.spyOn(document, "querySelectorAll").mockImplementation((selector) => {
      if (selector === ":hover") {
        const hoveredElements = [document.documentElement, document.body, hovered]
        return {
          length: hoveredElements.length,
          item: (index: number) => hoveredElements[index] ?? null,
        } as unknown as NodeListOf<Element>
      }

      return [] as unknown as NodeListOf<Element>
    })

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("backtick")),
      onTrigger,
    })

    dispatchKeyboardEvent("keydown", "`")
    await Promise.resolve()
    dispatchKeyboardEvent("keyup", "`")

    await vi.waitFor(() => {
      expect(onTrigger).toHaveBeenCalledWith(
        blockAt({ x: 70, y: 50 }),
        expect.objectContaining({
          pageTranslation: expect.objectContaining({
            node: expect.objectContaining({ hotkey: "backtick" }),
          }),
        }),
      )
    })
  })

  it("triggers click-and-hold node translation after the hold delay", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const target = document.createElement("div")
    document.body.append(target)

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("clickAndHold")),
      onTrigger,
    })

    dispatchMouseEvent("mousedown", { button: 0, clientX: 30, clientY: 40 }, target)
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(500)

    expect(onTrigger).toHaveBeenCalledWith(
      blockAt({ x: 30, y: 40 }),
      expect.objectContaining({
        pageTranslation: expect.objectContaining({
          node: expect.objectContaining({ hotkey: "clickAndHold" }),
        }),
      }),
    )
  })

  it("does not start a long press after a click that outlasted the config read", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const target = document.createElement("p")
    document.body.append(target)
    let resolveConfig: (config: Config) => void = () => {}

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => new Promise<Config>((resolve) => (resolveConfig = resolve)),
      onTrigger,
    })

    dispatchMouseEvent("mousedown", { button: 0, clientX: 30, clientY: 40 }, target)
    dispatchMouseEvent("mouseup", { button: 0, clientX: 30, clientY: 40 }, target)
    resolveConfig(createConfig("clickAndHold"))
    await vi.advanceTimersByTimeAsync(1000)

    expect(onTrigger).not.toHaveBeenCalled()
  })

  it("rings the block while the hotkey is held and translates it once on release", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const preview = createPreview()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
      preview,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    dispatchKeyboardEvent("keydown", "Control")
    await Promise.resolve()

    await vi.advanceTimersByTimeAsync(499)
    expect(preview.show).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(preview.show).toHaveBeenCalledWith(
      { x: 70, y: 80 },
      expect.objectContaining({
        pageTranslation: expect.objectContaining({
          node: expect.objectContaining({ hotkey: "control" }),
        }),
      }),
    )
    // Held: nothing is translated yet.
    await vi.advanceTimersByTimeAsync(1000)
    expect(onTrigger).not.toHaveBeenCalled()

    dispatchKeyboardEvent("keyup", "Control")
    await flushMicrotasks()

    expect(preview.hide).toHaveBeenCalledTimes(1)
    expect(onTrigger).toHaveBeenCalledTimes(1)
    expect(onTrigger).toHaveBeenCalledWith(
      blockAt({ x: 70, y: 80 }),
      expect.objectContaining({
        pageTranslation: expect.objectContaining({
          node: expect.objectContaining({ hotkey: "control" }),
        }),
      }),
    )
  })

  it("moves the ring with the pointer and translates where it last was", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const preview = createPreview()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("alt")),
      onTrigger,
      preview,
    })

    dispatchMouseEvent("mousemove", { clientX: 10, clientY: 10 })
    dispatchKeyboardEvent("keydown", "Alt")
    await vi.advanceTimersByTimeAsync(500)

    // Every move counts while the ring shows, however quick the moves come.
    dispatchMouseEvent("mousemove", { clientX: 40, clientY: 10 })
    dispatchMouseEvent("mousemove", { clientX: 80, clientY: 10 })
    expect(preview.show).toHaveBeenLastCalledWith({ x: 80, y: 10 }, expect.anything())

    dispatchKeyboardEvent("keyup", "Alt")
    await flushMicrotasks()

    expect(onTrigger).toHaveBeenCalledTimes(1)
    expect(onTrigger).toHaveBeenCalledWith(blockAt({ x: 80, y: 10 }), expect.anything())
  })

  it("translates the block the ring framed, even when the pointer has moved on", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const paragraph = document.createElement("p")
    document.body.append(paragraph)
    const preview = createPreview(paragraph)

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
      preview,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    dispatchKeyboardEvent("keydown", "Control")
    await vi.advanceTimersByTimeAsync(500)
    // Into the gap below the paragraph, where the ring waits before growing.
    dispatchMouseEvent("mousemove", { clientX: 70, clientY: 120 })
    dispatchKeyboardEvent("keyup", "Control")
    await flushMicrotasks()

    expect(onTrigger).toHaveBeenCalledTimes(1)
    expect(onTrigger).toHaveBeenCalledWith(paragraph, expect.anything())
  })

  it("translates at the pointer when the framed block left the page", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const preview = createPreview(document.createElement("p"))

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
      preview,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    dispatchKeyboardEvent("keydown", "Control")
    await vi.advanceTimersByTimeAsync(500)
    dispatchKeyboardEvent("keyup", "Control")
    await flushMicrotasks()

    expect(onTrigger).toHaveBeenCalledWith(blockAt({ x: 70, y: 80 }), expect.anything())
  })

  it("translates nothing where no block is under the pointer", async () => {
    mocks.findNearestAncestorBlockNodeAt.mockReturnValue(null)
    const onTrigger = vi.fn<(...args: any[]) => any>()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    dispatchKeyboardEvent("keydown", "Control")
    await flushMicrotasks()
    dispatchKeyboardEvent("keyup", "Control")
    await flushMicrotasks()

    expect(mocks.findNearestAncestorBlockNodeAt).toHaveBeenCalledWith(
      { x: 70, y: 80 },
      expect.anything(),
    )
    expect(onTrigger).not.toHaveBeenCalled()
  })

  it("translates a tap on release without showing the ring", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const preview = createPreview()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("shift")),
      onTrigger,
      preview,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    dispatchKeyboardEvent("keydown", "Shift")
    await vi.advanceTimersByTimeAsync(200)
    dispatchKeyboardEvent("keyup", "Shift")
    await vi.advanceTimersByTimeAsync(500)

    expect(onTrigger).toHaveBeenCalledTimes(1)
    expect(preview.show).not.toHaveBeenCalled()
  })

  it("cancels a held hotkey when another key creates a combo", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const preview = createPreview()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
      preview,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    dispatchKeyboardEvent("keydown", "Control")
    await vi.advanceTimersByTimeAsync(500)
    expect(preview.show).toHaveBeenCalled()

    dispatchKeyboardEvent("keydown", "a")
    await flushMicrotasks()
    expect(preview.hide).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(500)
    dispatchKeyboardEvent("keyup", "a")
    dispatchKeyboardEvent("keyup", "Control")
    await flushMicrotasks()

    expect(onTrigger).not.toHaveBeenCalled()
    expect(preview.show).toHaveBeenCalledTimes(1)
  })

  it("cancels the hotkey before the hold delay when another key creates a combo", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const preview = createPreview()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
      preview,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    dispatchKeyboardEvent("keydown", "Control")
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(250)

    dispatchKeyboardEvent("keydown", "a")
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(500)
    dispatchKeyboardEvent("keyup", "a")
    dispatchKeyboardEvent("keyup", "Control")
    await Promise.resolve()

    expect(onTrigger).not.toHaveBeenCalled()
    expect(preview.show).not.toHaveBeenCalled()
  })

  it("cancels a held hotkey on a click, as Ctrl+click opens a link", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const preview = createPreview()
    const link = document.createElement("a")
    document.body.append(link)

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
      preview,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    dispatchKeyboardEvent("keydown", "Control")
    await vi.advanceTimersByTimeAsync(500)
    click(link, { button: 0, clientX: 70, clientY: 80, ctrlKey: true })
    dispatchKeyboardEvent("keyup", "Control")
    await flushMicrotasks()

    expect(preview.hide).toHaveBeenCalledTimes(1)
    expect(onTrigger).not.toHaveBeenCalled()
  })

  it("cancels a held hotkey on a click the page keeps to itself", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    // A carousel card cancels pointerdown, so no mousedown follows, and stops the press
    // before it reaches the document.
    const card = document.createElement("a")
    card.addEventListener("pointerdown", (event) => {
      event.preventDefault()
      event.stopPropagation()
    })
    document.body.append(card)

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    dispatchKeyboardEvent("keydown", "Control")
    await flushMicrotasks()
    click(card, { button: 0, clientX: 70, clientY: 80, ctrlKey: true })
    dispatchKeyboardEvent("keyup", "Control")
    await flushMicrotasks()

    expect(onTrigger).not.toHaveBeenCalled()
  })

  it("cancels a press when a click comes while its config is read", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const preview = createPreview()
    const link = document.createElement("a")
    document.body.append(link)

    // Reading the config takes a few milliseconds, as storage does.
    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () =>
        new Promise((resolve) => setTimeout(() => resolve(createConfig("control")), 5)),
      onTrigger,
      preview,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    // A mouse button set up as Ctrl+click sends both at once.
    dispatchKeyboardEvent("keydown", "Control")
    click(link, { button: 0, clientX: 70, clientY: 80, ctrlKey: true })
    await vi.advanceTimersByTimeAsync(1000)
    dispatchKeyboardEvent("keyup", "Control")
    await vi.advanceTimersByTimeAsync(10)

    expect(preview.show).not.toHaveBeenCalled()
    expect(onTrigger).not.toHaveBeenCalled()

    // The next press works as usual.
    dispatchKeyboardEvent("keydown", "Control")
    await vi.advanceTimersByTimeAsync(10)
    dispatchKeyboardEvent("keyup", "Control")
    await vi.advanceTimersByTimeAsync(10)
    expect(onTrigger).toHaveBeenCalledTimes(1)
  })

  it("cancels a held hotkey on a key stopped on the window, as select-all stops Ctrl+A", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const selectAll = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key === "a") event.stopPropagation()
    }
    window.addEventListener("keydown", selectAll, true)

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    dispatchKeyboardEvent("keydown", "Control", { ctrlKey: true })
    await flushMicrotasks()
    dispatchKeyboardEvent("keydown", "a", { ctrlKey: true })
    await flushMicrotasks()
    dispatchKeyboardEvent("keyup", "a", { ctrlKey: true })
    dispatchKeyboardEvent("keyup", "Control")
    await flushMicrotasks()
    window.removeEventListener("keydown", selectAll, true)

    expect(onTrigger).not.toHaveBeenCalled()
  })

  it("cancels a held hotkey on a second mouse button, which sends mousedown but no pointerdown", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const paragraph = document.createElement("p")
    document.body.append(paragraph)

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    // The left button is held from before the hotkey.
    paragraph.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        button: 0,
        buttons: 1,
        clientX: 70,
        clientY: 80,
      }),
    )
    dispatchMouseEvent("mousedown", { button: 0, buttons: 1, clientX: 70, clientY: 80 }, paragraph)
    dispatchKeyboardEvent("keydown", "Control")
    await flushMicrotasks()
    // The right button joins it.
    dispatchMouseEvent("mousedown", { button: 2, buttons: 3, clientX: 70, clientY: 80 }, paragraph)
    dispatchMouseEvent("mouseup", { button: 2, buttons: 1, clientX: 70, clientY: 80 }, paragraph)
    dispatchKeyboardEvent("keyup", "Control")
    await flushMicrotasks()
    dispatchMouseEvent("mouseup", { button: 0, buttons: 0, clientX: 70, clientY: 80 }, paragraph)

    expect(onTrigger).not.toHaveBeenCalled()
  })

  it("hears the release of a hotkey whose keydown and keyup the page both keeps to itself", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const preview = createPreview()
    // A focused widget, such as a remote desktop console, keeps every key from the document.
    const widget = document.createElement("div")
    for (const type of ["keydown", "keyup"] as const) {
      widget.addEventListener(type, (event) => event.stopPropagation())
    }
    document.body.append(widget)

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
      preview,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    // A key typed into the widget comes up there too, so the next press starts clean.
    dispatchKeyboardEvent("keydown", "a", {}, widget)
    dispatchKeyboardEvent("keyup", "a", {}, widget)
    await flushMicrotasks()

    dispatchKeyboardEvent("keydown", "Control", {}, widget)
    await vi.advanceTimersByTimeAsync(600)
    expect(preview.show).toHaveBeenCalledTimes(1)
    dispatchKeyboardEvent("keyup", "Control", {}, widget)
    await vi.advanceTimersByTimeAsync(10)
    expect(preview.hide).toHaveBeenCalled()
    expect(onTrigger).toHaveBeenCalledTimes(1)

    // The press ended, so the next one works too.
    dispatchKeyboardEvent("keydown", "Control", {}, widget)
    await vi.advanceTimersByTimeAsync(10)
    dispatchKeyboardEvent("keyup", "Control", {}, widget)
    await vi.advanceTimersByTimeAsync(10)
    expect(onTrigger).toHaveBeenCalledTimes(2)
  })

  it("drops a held hotkey when the window loses focus", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const preview = createPreview()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("alt")),
      onTrigger,
      preview,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    dispatchKeyboardEvent("keydown", "Alt")
    await vi.advanceTimersByTimeAsync(500)
    window.dispatchEvent(new FocusEvent("blur"))

    expect(preview.hide).toHaveBeenCalledTimes(1)

    // The release came back late, or went to the other window.
    dispatchKeyboardEvent("keyup", "Alt")
    await flushMicrotasks()
    expect(onTrigger).not.toHaveBeenCalled()
  })

  it("drops a press when the tab is switched away while its config is read", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const preview = createPreview()

    // Reading the config takes a few milliseconds, as storage does.
    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () =>
        new Promise((resolve) => setTimeout(() => resolve(createConfig("control")), 5)),
      onTrigger,
      preview,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    // A mouse tool sends Ctrl+PgDn all at once. The browser keeps PgDn and switches tabs,
    // and the Ctrl release goes to the other tab.
    dispatchKeyboardEvent("keydown", "Control")
    window.dispatchEvent(new FocusEvent("blur"))
    await vi.advanceTimersByTimeAsync(1000)

    expect(preview.show).not.toHaveBeenCalled()

    // Back on the tab, the next press works as usual.
    dispatchKeyboardEvent("keydown", "Control")
    await vi.advanceTimersByTimeAsync(600)
    expect(preview.show).toHaveBeenCalledTimes(1)

    dispatchKeyboardEvent("keyup", "Control")
    await vi.advanceTimersByTimeAsync(10)
    expect(onTrigger).toHaveBeenCalledTimes(1)
    expect(onTrigger).toHaveBeenCalledWith(blockAt({ x: 70, y: 80 }), expect.anything())
  })

  it("drops a held hotkey when the page is hidden, and ignores one pressed while hidden", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const preview = createPreview()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
      preview,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    dispatchKeyboardEvent("keydown", "Control")
    await vi.advanceTimersByTimeAsync(500)
    expect(preview.show).toHaveBeenCalledTimes(1)

    const visibilityState = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    document.dispatchEvent(new Event("visibilitychange"))
    expect(preview.hide).toHaveBeenCalledTimes(1)

    dispatchKeyboardEvent("keyup", "Control")
    await flushMicrotasks()
    expect(onTrigger).not.toHaveBeenCalled()

    // A key that reaches the page only after it was hidden starts nothing.
    dispatchKeyboardEvent("keydown", "Control")
    await vi.advanceTimersByTimeAsync(1000)
    expect(preview.show).toHaveBeenCalledTimes(1)

    visibilityState.mockRestore()
  })

  it("translates the first tap after another key was pressed and released", async () => {
    const onTrigger = vi.fn<(...args: any[]) => any>()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    // Space scrolls the page first.
    dispatchKeyboardEvent("keydown", " ")
    dispatchKeyboardEvent("keyup", " ")
    await flushMicrotasks()
    dispatchKeyboardEvent("keydown", "Control")
    await flushMicrotasks()
    dispatchKeyboardEvent("keyup", "Control")

    await vi.waitFor(() => {
      expect(onTrigger).toHaveBeenCalledTimes(1)
    })
  })

  it("does not translate when the hotkey joins a key that is still held", async () => {
    const onTrigger = vi.fn<(...args: any[]) => any>()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("shift")),
      onTrigger,
    })

    // Ctrl+Shift+T, with Shift as the hotkey
    dispatchKeyboardEvent("keydown", "Control", { ctrlKey: true })
    await flushMicrotasks()
    dispatchKeyboardEvent("keydown", "Shift", { ctrlKey: true, shiftKey: true })
    await flushMicrotasks()
    dispatchKeyboardEvent("keyup", "Shift", { ctrlKey: true })
    dispatchKeyboardEvent("keyup", "Control")
    await flushMicrotasks()

    expect(onTrigger).not.toHaveBeenCalled()
  })

  it("cancels the hotkey when a selection shortcut takes a key the hotkey never sees", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("alt")),
      onTrigger,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    dispatchKeyboardEvent("keydown", "Alt")
    await Promise.resolve()
    // Alt+T ran selection translation; its "T" keydown never reached the document.
    window.dispatchEvent(new Event(SELECTION_SHORTCUT_CLAIMED_EVENT))
    await vi.advanceTimersByTimeAsync(500)
    dispatchKeyboardEvent("keyup", "Alt")
    await Promise.resolve()

    expect(onTrigger).not.toHaveBeenCalled()
  })

  it("does not trigger while the caller says the event should be ignored", async () => {
    const onTrigger = vi.fn<(...args: any[]) => any>()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
      shouldIgnoreEvent: () => true,
    })

    dispatchMouseEvent("mousemove", { clientX: 50, clientY: 60 })
    dispatchKeyboardEvent("keydown", "Control")
    await Promise.resolve()
    dispatchKeyboardEvent("keyup", "Control")
    await Promise.resolve()

    expect(onTrigger).not.toHaveBeenCalled()
  })

  it("translates the hovered paragraph when the custom shortcut is let go, and keeps the keys from the page", async () => {
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const pageListener = vi.fn<(event: KeyboardEvent) => void>()
    window.addEventListener("keydown", pageListener)

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("custom")),
      onTrigger,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    const keyQ = await pressAltQ()
    await flushMicrotasks()
    expect(onTrigger).not.toHaveBeenCalled()

    // Q comes up first, still with Option down, so as "œ" again.
    dispatchKeyboardEvent("keyup", "œ", { code: "KeyQ", altKey: true })
    await vi.waitFor(() => {
      expect(onTrigger).toHaveBeenCalledWith(
        blockAt({ x: 70, y: 80 }),
        expect.objectContaining({
          pageTranslation: expect.objectContaining({
            node: expect.objectContaining({ hotkey: "custom" }),
          }),
        }),
      )
    })
    expect(keyQ.defaultPrevented).toBe(true)
    expect(pageListener.mock.calls.map(([event]) => event)).not.toContain(keyQ)
    window.removeEventListener("keydown", pageListener)
  })

  it("rings the block while the custom shortcut is held and translates it once when any of its keys comes up", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const preview = createPreview()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("custom")),
      onTrigger,
      preview,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    await pressAltQ()
    const repeats = [1, 2, 3].map(() =>
      dispatchKeyboardEvent("keydown", "œ", { code: "KeyQ", altKey: true, repeat: true }),
    )
    await vi.advanceTimersByTimeAsync(500)

    expect(repeats.every((event) => event.defaultPrevented)).toBe(true)
    expect(preview.show).toHaveBeenCalledWith({ x: 70, y: 80 }, expect.anything())
    expect(onTrigger).not.toHaveBeenCalled()

    // Option first, then Q.
    dispatchKeyboardEvent("keyup", "Alt", { code: "AltLeft" })
    await flushMicrotasks()
    dispatchKeyboardEvent("keyup", "q", { code: "KeyQ" })
    await flushMicrotasks()

    expect(preview.hide).toHaveBeenCalledTimes(1)
    expect(onTrigger).toHaveBeenCalledTimes(1)
  })

  it("cancels a held custom shortcut when another key joins it", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const preview = createPreview()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("custom")),
      onTrigger,
      preview,
    })

    dispatchMouseEvent("mouseover", { clientX: 70, clientY: 80 })
    await pressAltQ()
    await vi.advanceTimersByTimeAsync(500)
    dispatchKeyboardEvent("keydown", "Escape", { code: "Escape", altKey: true })
    await flushMicrotasks()
    expect(preview.hide).toHaveBeenCalledTimes(1)

    dispatchKeyboardEvent("keyup", "Escape", { code: "Escape", altKey: true })
    dispatchKeyboardEvent("keyup", "œ", { code: "KeyQ", altKey: true })
    dispatchKeyboardEvent("keyup", "Alt", { code: "AltLeft" })
    await flushMicrotasks()

    expect(onTrigger).not.toHaveBeenCalled()
  })

  it("leaves other keys alone while the custom shortcut is chosen", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("custom", "Control+Q")),
      onTrigger,
    })

    // Its modifier tapped or held alone, as the single-key hotkeys are.
    dispatchKeyboardEvent("keydown", "Control", { ctrlKey: true })
    await vi.advanceTimersByTimeAsync(500)
    dispatchKeyboardEvent("keyup", "Control")
    // Another combination with the same modifier.
    const copy = dispatchKeyboardEvent("keydown", "c", { code: "KeyC", ctrlKey: true })
    await vi.advanceTimersByTimeAsync(500)

    expect(onTrigger).not.toHaveBeenCalled()
    expect(copy.defaultPrevented).toBe(false)
  })

  it("does not listen for the custom shortcut while another hotkey is chosen", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("control")),
      onTrigger,
    })

    const keyQ = await pressAltQ()
    await vi.advanceTimersByTimeAsync(500)

    expect(onTrigger).not.toHaveBeenCalled()
    expect(keyQ.defaultPrevented).toBe(false)
  })

  it("does nothing, and keeps no keys from the page, while page translation is switched off", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const switchedOff = (hotkey: Config["pageTranslation"]["node"]["hotkey"]) => {
      const config = createConfig(hotkey)
      config.pageTranslation.enabled = false
      return config
    }
    let config = switchedOff("custom")

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(config),
      onTrigger,
    })

    const keyQ = await pressAltQ()
    await vi.advanceTimersByTimeAsync(500)
    expect(keyQ.defaultPrevented).toBe(false)

    config = switchedOff("backtick")
    dispatchMouseEvent("mousemove", { clientX: 50, clientY: 60 })
    dispatchKeyboardEvent("keydown", "`")
    await flushMicrotasks()
    dispatchKeyboardEvent("keyup", "`")
    await vi.advanceTimersByTimeAsync(500)

    expect(onTrigger).not.toHaveBeenCalled()
  })

  it("lets the custom shortcut through to a field, also one inside a shadow root", async () => {
    const onTrigger = vi.fn<(...args: any[]) => any>()
    const host = document.createElement("div")
    document.body.append(host)
    const field = document.createElement("input")
    host.attachShadow({ mode: "open" }).append(field)

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("custom")),
      onTrigger,
    })

    const keyQ = await pressAltQ(field, { composed: true })
    await flushMicrotasks()

    expect(onTrigger).not.toHaveBeenCalled()
    expect(keyQ.defaultPrevented).toBe(false)
  })

  it("does not start click-and-hold translation from document surface targets", async () => {
    vi.useFakeTimers()
    const onTrigger = vi.fn<(...args: any[]) => any>()

    teardown = registerNodeTranslationTriggerListeners({
      getConfig: () => Promise.resolve(createConfig("clickAndHold")),
      onTrigger,
    })

    dispatchMouseEvent("mousedown", { button: 0, clientX: 900, clientY: 100 }, document.body)
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(500)

    dispatchMouseEvent(
      "mousedown",
      { button: 0, clientX: 900, clientY: 100 },
      document.documentElement,
    )
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(500)

    expect(onTrigger).not.toHaveBeenCalled()
  })
})
