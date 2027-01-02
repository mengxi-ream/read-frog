import type { PreparedPicture } from "../render"
import { expect, it } from "vitest"
import { passageAt } from "../render"

/** Two rows 2 px apart where a pixel of the picture is one of the window's, the lower one shorter. */
const ROWS = [
  { id: 0, cx: 50, cy: 5, width: 100, height: 8, angle: 0 },
  { id: 1, cx: 50, cy: 15, width: 60, height: 8, angle: 0 },
]
const PICTURE = {
  kind: "standard",
  texts: ROWS,
  layouts: new Map(
    ROWS.map(({ id, width, height }) => [
      id,
      {
        angle: 0,
        bounds: { left: -width / 2, right: width / 2, top: -height / 2, bottom: height / 2 },
      },
    ]),
  ),
} as unknown as PreparedPicture

it.each([
  ["in a row, though a shorter one is within reach", 7, 0],
  ["in the shorter one", 13, 1],
  ["between them, nearer to the longer", 9.5, 0],
  ["within reach of one", 22, 1],
  ["out of reach of both", 25, undefined],
])("finds the passage of a click %s", (_name, y, id) => {
  expect(passageAt(PICTURE, { x: 50, y }, 1)?.id).toBe(id)
})
