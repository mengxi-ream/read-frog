// @vitest-environment jsdom
import type { SelectionRangeSnapshot } from "../../utils"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MARGIN } from "@/utils/constants/selection"
import { IN_PAGE_PANEL_WIDTH_VAR } from "@/utils/in-page-panel"
import {
  collectSelectionScrollTargets,
  collectSelectionShadowRoots,
  createSelectionAnchorTracker,
  getPhoneToolbarPosition,
  getSelectionDirection,
  getToolbarViewportPosition,
  getViewportRect,
  measureSelectionAnchor,
  SelectionDirection,
  viewportPointToHostPoint,
} from "../positioning"

function createRect({
  left,
  top,
  width,
  height,
}: {
  left: number
  top: number
  width: number
  height: number
}) {
  return {
    x: left,
    y: top,
    top,
    right: left + width,
    bottom: top + height,
    left,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect
}

const viewport = {
  top: 0,
  right: 1200,
  bottom: 800,
  left: 0,
  width: 1200,
  height: 800,
}

describe("selection toolbar positioning", () => {
  let rangeRects: DOMRect[]
  let rangeInvalid: boolean
  let rangeSnapshot: SelectionRangeSnapshot
  let visualViewportDescriptor: PropertyDescriptor | undefined

  beforeEach(() => {
    document.body.textContent = "Selected text"
    const textNode = document.body.firstChild as Text
    rangeSnapshot = {
      startContainer: textNode,
      startOffset: 0,
      endContainer: textNode,
      endOffset: textNode.length,
    }
    rangeRects = [createRect({ left: 100, top: 100, width: 120, height: 24 })]
    rangeInvalid = false
    visualViewportDescriptor = Object.getOwnPropertyDescriptor(window, "visualViewport")

    vi.spyOn(document, "createRange").mockImplementation(
      () =>
        ({
          setStart: () => {
            if (rangeInvalid) throw new Error("detached range")
          },
          setEnd: () => {
            if (rangeInvalid) throw new Error("detached range")
          },
          getClientRects: () => {
            if (rangeInvalid) throw new Error("detached range")
            return rangeRects as unknown as DOMRectList
          },
          getBoundingClientRect: () =>
            rangeRects[0] ?? createRect({ left: 0, top: 0, width: 0, height: 0 }),
        }) as unknown as Range,
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (visualViewportDescriptor) {
      Object.defineProperty(window, "visualViewport", visualViewportDescriptor)
    } else {
      Reflect.deleteProperty(window, "visualViewport")
    }
  })

  it("reads visual viewport offsets and dimensions", () => {
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: Object.assign(new EventTarget(), {
        offsetLeft: 12,
        offsetTop: 34,
        width: 900,
        height: 600,
      }),
    })

    expect(getViewportRect()).toEqual({
      top: 34,
      right: 912,
      bottom: 634,
      left: 12,
      width: 900,
      height: 600,
    })
  })

  it("stops at the side panel in the page while it is open, which covers the rest", () => {
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: Object.assign(new EventTarget(), {
        offsetLeft: 0,
        offsetTop: 0,
        width: 1000,
        height: 600,
      }),
    })
    const html = document.documentElement
    // jsdom lays nothing out.
    vi.spyOn(html, "clientWidth", "get").mockReturnValue(1000)
    html.style.setProperty(IN_PAGE_PANEL_WIDTH_VAR, "400px")

    try {
      expect(getViewportRect()).toMatchObject({ left: 0, right: 600, width: 600 })

      html.style.removeProperty(IN_PAGE_PANEL_WIDTH_VAR)
      expect(getViewportRect()).toMatchObject({ left: 0, right: 1000, width: 1000 })
    } finally {
      html.style.removeProperty(IN_PAGE_PANEL_WIDTH_VAR)
    }
  })

  it.each([
    [100, 100, 200, 200, SelectionDirection.BOTTOM_RIGHT],
    [200, 100, 100, 200, SelectionDirection.BOTTOM_LEFT],
    [100, 200, 200, 100, SelectionDirection.TOP_RIGHT],
    [200, 200, 100, 100, SelectionDirection.TOP_LEFT],
  ])("detects all selection directions", (startX, startY, endX, endY, direction) => {
    expect(getSelectionDirection(startX, startY, endX, endY)).toBe(direction)
  })

  it("positions and clamps a toolbar inside the viewport", () => {
    expect(
      getToolbarViewportPosition(
        SelectionDirection.BOTTOM_RIGHT,
        { x: 1190, y: 790 },
        { width: 200, height: 50 },
        viewport,
        25,
      ),
    ).toEqual({ x: 975, y: 725 })
  })

  describe("placement", () => {
    const toolbarSize = { width: 200, height: 50 }
    // Two lines, 100–124 and 130–154.
    const twoLines = { top: 100, bottom: 154 }
    const place = (
      placement: "followDirection" | "above" | "below",
      direction: SelectionDirection,
      anchor: { x: number; y: number },
      bounds: { top: number; bottom: number } | null,
    ) => getToolbarViewportPosition(direction, anchor, toolbarSize, viewport, 25, placement, bounds)

    it.each([
      // Dragged down to the second line: below the cursor, as it always was.
      ["followDirection", { x: 180, y: 162 }],
      // Above the first line, not over the selected text.
      ["above", { x: 180, y: 42 }],
      ["below", { x: 180, y: 162 }],
    ] as const)("opens %s a selection dragged downward", (placement, expected) => {
      expect(
        place(placement, SelectionDirection.BOTTOM_RIGHT, { x: 180, y: 142 }, twoLines),
      ).toEqual(expected)
    })

    it.each([
      ["followDirection", { x: 25, y: 35 }],
      ["above", { x: 25, y: 35 }],
      // Below the last line, though the drag ended on the first.
      ["below", { x: 25, y: 162 }],
    ] as const)("opens %s a selection dragged upward", (placement, expected) => {
      expect(place(placement, SelectionDirection.TOP_LEFT, { x: 110, y: 105 }, twoLines)).toEqual(
        expected,
      )
    })

    it("moves below when there is no room above", () => {
      expect(
        place("above", SelectionDirection.BOTTOM_RIGHT, { x: 180, y: 52 }, { top: 10, bottom: 64 }),
      ).toEqual({ x: 180, y: 72 })
    })

    it("moves above when there is no room below", () => {
      expect(
        place("below", SelectionDirection.TOP_RIGHT, { x: 110, y: 742 }, { top: 730, bottom: 784 }),
      ).toEqual({ x: 110, y: 672 })
    })

    it.each([
      ["above", { x: 300, y: 330 }],
      ["below", { x: 300, y: 420 }],
    ] as const)(
      "opens %s the cursor when the selection is taller than the viewport",
      (placement, expected) => {
        expect(
          place(
            placement,
            SelectionDirection.BOTTOM_RIGHT,
            { x: 300, y: 400 },
            { top: -500, bottom: 1500 },
          ),
        ).toEqual(expected)
      },
    )

    it("uses the cursor when the selection's bounds are unknown", () => {
      expect(place("above", SelectionDirection.BOTTOM_RIGHT, { x: 180, y: 142 }, null)).toEqual({
        x: 180,
        y: 72,
      })
    })

    it("keeps a selection scrolled out of view at the viewport's edge", () => {
      expect(
        place(
          "above",
          SelectionDirection.BOTTOM_RIGHT,
          { x: 200, y: -100 },
          { top: -200, bottom: -100 },
        ),
      ).toEqual({ x: 200, y: 25 })
    })
  })

  describe("on a phone", () => {
    const toolbar = { width: 330, height: 40 }
    const screen = { top: 0, right: 412, bottom: 730, left: 0, width: 412, height: 730 }

    it("stands at the bottom, in the middle, wherever the selection above it is", () => {
      const docked = { x: 41, y: 674 }
      expect(getPhoneToolbarPosition(toolbar, screen, MARGIN, null)).toEqual(docked)
      expect(getPhoneToolbarPosition(toolbar, screen, MARGIN, { top: 300, bottom: 320 })).toEqual(
        docked,
      )
    })

    it("keeps a bar as wide as it gets between the screen's edges", () => {
      const narrow = { ...screen, right: 360, width: 360 }
      const { x } = getPhoneToolbarPosition({ width: 340, height: 40 }, narrow, MARGIN, null)
      expect(x).toBe(10)
    })

    it("stands above the keyboard, of which only the visual viewport tells", () => {
      const aboveKeyboard = { ...screen, top: 40, bottom: 470, height: 430 }
      expect(
        getPhoneToolbarPosition(toolbar, aboveKeyboard, MARGIN, { top: 100, bottom: 120 }).y,
      ).toBe(414)
    })

    it("goes above the system's menu of a selection it would lie on", () => {
      expect(getPhoneToolbarPosition(toolbar, screen, MARGIN, { top: 650, bottom: 670 }).y).toBe(
        521,
      )
    })

    it("stays at the bottom for a selection with no room above it", () => {
      expect(getPhoneToolbarPosition(toolbar, screen, MARGIN, { top: 20, bottom: 720 }).y).toBe(674)
      expect(getPhoneToolbarPosition(toolbar, screen, MARGIN, { top: -900, bottom: 1400 }).y).toBe(
        674,
      )
    })

    it("follows the selection in a frame, whose bottom may be off the screen", () => {
      const tallFrame = { ...screen, bottom: 5000, height: 5000 }
      expect(
        getPhoneToolbarPosition(
          toolbar,
          tallFrame,
          MARGIN,
          { top: 300, bottom: 320 },
          { beside: true },
        ).y,
      ).toBe(352)
    })
  })

  it("measures how far a selection reaches up and down across its rects", () => {
    rangeRects = [
      createRect({ left: 100, top: 100, width: 120, height: 24 }),
      createRect({ left: 100, top: 130, width: 80, height: 24 }),
    ]
    const tracker = createSelectionAnchorTracker([rangeSnapshot], { x: 175, y: 150 })

    rangeRects = [
      createRect({ left: 100, top: 40, width: 120, height: 24 }),
      createRect({ left: 100, top: 70, width: 80, height: 24 }),
    ]

    expect(measureSelectionAnchor(tracker!, viewport)).toMatchObject({
      status: "visible",
      bounds: { top: 40, bottom: 94 },
    })
  })

  it("converts viewport coordinates through a translated and scaled host", () => {
    const host = {
      offsetWidth: 1200,
      offsetHeight: 800,
      getBoundingClientRect: () => createRect({ left: -100, top: -200, width: 600, height: 400 }),
    }

    expect(viewportPointToHostPoint({ x: 200, y: 100 }, host)).toEqual({ x: 600, y: 600 })
  })

  it("keeps the pointer offset while the selected range moves", () => {
    const tracker = createSelectionAnchorTracker([rangeSnapshot], { x: 210, y: 124 })
    expect(tracker).not.toBeNull()

    rangeRects = [createRect({ left: 100, top: 40, width: 120, height: 24 })]
    const measurement = measureSelectionAnchor(tracker!, viewport)

    expect(measurement).toMatchObject({
      status: "visible",
      anchor: { x: 210, y: 64 },
    })
  })

  it("falls back to the nearest visible rect when wrapping changes", () => {
    rangeRects = [
      createRect({ left: 100, top: 100, width: 120, height: 24 }),
      createRect({ left: 100, top: 130, width: 80, height: 24 }),
    ]
    const tracker = createSelectionAnchorTracker([rangeSnapshot], { x: 175, y: 150 })
    expect(tracker?.reference.rectIndex).toBe(1)

    rangeRects = [createRect({ left: 100, top: 80, width: 160, height: 24 })]
    const measurement = measureSelectionAnchor(tracker!, viewport)

    expect(measurement).toMatchObject({
      status: "visible",
      tracker: { reference: { rectIndex: 0 } },
    })
  })

  it.each([
    ["above", createRect({ left: 100, top: -100, width: 120, height: 24 }), { x: 210, y: -76 }],
    ["below", createRect({ left: 100, top: 900, width: 120, height: 24 }), { x: 210, y: 924 }],
    ["left", createRect({ left: -200, top: 100, width: 120, height: 24 }), { x: -90, y: 124 }],
    ["right", createRect({ left: 1300, top: 100, width: 120, height: 24 }), { x: 1410, y: 124 }],
    [
      "diagonally",
      createRect({ left: 1300, top: 900, width: 120, height: 24 }),
      { x: 1410, y: 924 },
    ],
  ])("keeps an anchor when the selection moves %s offscreen", (_, rect, expectedAnchor) => {
    const tracker = createSelectionAnchorTracker([rangeSnapshot], { x: 210, y: 124 })
    rangeRects = [rect]

    expect(measureSelectionAnchor(tracker!, viewport)).toMatchObject({
      status: "offscreen",
      anchor: expectedAnchor,
      tracker: { lastAnchor: expectedAnchor },
    })
  })

  it("tracks an offscreen reference rect while another selection rect remains visible", () => {
    rangeRects = [
      createRect({ left: 100, top: 100, width: 120, height: 24 }),
      createRect({ left: 100, top: 130, width: 80, height: 24 }),
    ]
    const tracker = createSelectionAnchorTracker([rangeSnapshot], { x: 175, y: 150 })
    expect(tracker?.reference.rectIndex).toBe(1)

    rangeRects = [
      createRect({ left: 100, top: 100, width: 120, height: 24 }),
      createRect({ left: 100, top: 900, width: 80, height: 24 }),
    ]

    expect(measureSelectionAnchor(tracker!, viewport)).toMatchObject({
      status: "visible",
      anchor: { x: 175, y: 920 },
      tracker: { reference: { rectIndex: 1 }, lastAnchor: { x: 175, y: 920 } },
    })
  })

  it("falls back to the nearest offscreen rect when wrapping changes", () => {
    rangeRects = [
      createRect({ left: 100, top: 100, width: 120, height: 24 }),
      createRect({ left: 100, top: 130, width: 80, height: 24 }),
    ]
    const tracker = createSelectionAnchorTracker([rangeSnapshot], { x: 175, y: 150 })
    expect(tracker?.reference.rectIndex).toBe(1)

    rangeRects = [createRect({ left: 100, top: -100, width: 160, height: 24 })]

    expect(measureSelectionAnchor(tracker!, viewport)).toMatchObject({
      status: "offscreen",
      anchor: { x: 175, y: -76 },
      tracker: {
        reference: { rectIndex: 0, offsetX: 75, offsetY: 24 },
        lastAnchor: { x: 175, y: -76 },
      },
    })
  })

  it("preserves the last anchor while a connected range has no geometry", () => {
    const tracker = createSelectionAnchorTracker([rangeSnapshot], { x: 210, y: 124 })
    rangeRects = []

    const measurement = measureSelectionAnchor(tracker!, viewport)

    expect(measurement).toEqual({
      status: "offscreen",
      anchor: { x: 210, y: 124 },
      tracker,
      // Nothing to measure; the toolbar keeps the bounds it last had.
      bounds: null,
    })
    expect(measurement.status === "invalid" ? null : measurement.tracker).toBe(tracker)
  })

  it("reports invalid detached ranges", () => {
    const tracker = createSelectionAnchorTracker([rangeSnapshot], { x: 210, y: 124 })
    rangeInvalid = true

    expect(measureSelectionAnchor(tracker!, viewport)).toEqual({ status: "invalid" })
  })

  it("reports invalid ranges when their boundary nodes are removed", () => {
    const tracker = createSelectionAnchorTracker([rangeSnapshot], { x: 210, y: 124 })
    document.body.textContent = ""

    expect(measureSelectionAnchor(tracker!, viewport)).toEqual({ status: "invalid" })
  })

  it("collects every nested shadow root containing the selection", () => {
    vi.restoreAllMocks()
    document.body.textContent = ""
    const outerHost = document.createElement("div")
    const outerRoot = outerHost.attachShadow({ mode: "open" })
    const innerHost = document.createElement("div")
    const innerRoot = innerHost.attachShadow({ mode: "open" })
    const textNode = document.createTextNode("Shadow selection")
    innerRoot.append(textNode)
    outerRoot.append(innerHost)
    document.body.append(outerHost)

    const roots = collectSelectionShadowRoots([
      {
        startContainer: textNode,
        startOffset: 0,
        endContainer: textNode,
        endOffset: textNode.length,
      },
    ])

    expect(roots).toEqual([innerRoot, outerRoot])
  })

  it("collects the complete ancestor chain as direct scroll targets", () => {
    vi.restoreAllMocks()
    document.body.textContent = ""
    const scroller = document.createElement("div")
    const paragraph = document.createElement("p")
    const textNode = document.createTextNode("Nested selection")
    paragraph.append(textNode)
    scroller.append(paragraph)
    document.body.append(scroller)

    const targets = collectSelectionScrollTargets([
      {
        startContainer: textNode,
        startOffset: 0,
        endContainer: textNode,
        endOffset: textNode.length,
      },
    ])

    expect(targets).toEqual([paragraph, scroller, document.body, document.documentElement])
  })
})
