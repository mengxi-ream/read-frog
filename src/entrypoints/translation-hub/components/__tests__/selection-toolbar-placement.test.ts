import { describe, expect, it } from "vitest"
import { placeHubSelectionToolbar } from "../selection-toolbar-placement"

const TOOLBAR = { width: 160, height: 30 }

/** The side panel's box with one line in it: 96 px tall, its bottom bar from 56. */
const ONE_LINE_BOX = {
  anchor: { x: 120, y: 21.4 },
  toolbar: TOOLBAR,
  inside: { left: 0, top: 0, right: 300, bottom: 56, width: 300, height: 56 },
  lines: { top: 10, bottom: 32.75 },
  box: { top: 0, bottom: 96 },
}

describe("placeHubSelectionToolbar", () => {
  it("puts the toolbar under the selected line in a box with room for it", () => {
    const position = placeHubSelectionToolbar({
      anchor: { x: 120, y: 23 },
      toolbar: TOOLBAR,
      inside: { left: 0, top: 0, right: 600, bottom: 344, width: 600, height: 344 },
      lines: { top: 12, bottom: 40 },
      box: { top: 0, bottom: 384 },
      shown: { top: -200, bottom: 900 },
    })

    expect(position).toEqual({ x: 120, y: 48 })
  })

  // Inside, neither above the line nor below it leaves room, and the toolbar would cover it.
  it("puts the toolbar above a box too short for it, with the rows above in sight", () => {
    const position = placeHubSelectionToolbar({ ...ONE_LINE_BOX, shown: { top: -48, bottom: 600 } })

    expect(position.y + TOOLBAR.height).toBeLessThanOrEqual(ONE_LINE_BOX.box.top)
  })

  it("puts the toolbar below a box too short for it, with the rows above out of sight", () => {
    const position = placeHubSelectionToolbar({ ...ONE_LINE_BOX, shown: { top: 0, bottom: 600 } })

    expect(position.y).toBeGreaterThanOrEqual(ONE_LINE_BOX.box.bottom)
  })

  // A long text, all of it selected, in the side panel's tallest box (240 px) scrolled to the top:
  // the selection's end is far below what the box shows.
  it("puts the toolbar right under the box, not under a caret scrolled out of it", () => {
    const position = placeHubSelectionToolbar({
      anchor: { x: 120, y: 340.9 },
      toolbar: TOOLBAR,
      inside: { left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200 },
      lines: { top: 10, bottom: 352.25 },
      box: { top: 0, bottom: 240 },
      shown: { top: 0, bottom: 700 },
    })

    expect(position.y).toBe(260)
  })

  // The side panel's tallest box with its last two lines selected: the bottom bar is below them,
  // so the toolbar goes above them while those rows show.
  it("puts the toolbar inside the box only in rows that show", () => {
    const lastLines = {
      anchor: { x: 120, y: 178 },
      toolbar: TOOLBAR,
      inside: { left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200 },
      lines: { top: 139, bottom: 191 },
      box: { top: 0, bottom: 240 },
    }

    expect(placeHubSelectionToolbar({ ...lastLines, shown: { top: 40, bottom: 700 } }).y).toBe(101)
    // Scrolled further, the rows above the lines are out of sight: right under the box instead.
    expect(placeHubSelectionToolbar({ ...lastLines, shown: { top: 131, bottom: 700 } }).y).toBe(248)
  })
})
