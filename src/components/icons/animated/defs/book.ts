import { defineAnimatedIcon, easeInOut } from "../engine"

const LEAF_MS = 560
const STAGGER_MS = 220

/**
 * A leaf of the right page turned until the cosine of its angle is `c`: 1 lying on the right
 * page, 0 standing on the spine, -1 lying on the left page. Its width is 9 × c, drawn by moving
 * the points rather than scaling, so the stroke keeps its width.
 */
function leaf(c: number) {
  const w = 9 * c
  if (Math.abs(w) < 0.05) return "M12 4.79V19"
  const rx = Math.abs(w).toFixed(3)
  const right = w > 0
  return `M12 6A${rx} 9 0 0 ${right ? 1 : 0} ${(12 + w).toFixed(3)} 6V19A${rx} 9 0 0 ${right ? 0 : 1} 12 19`
}

function turning(t: number, start: number) {
  const u = (t - start) / LEAF_MS
  if (u <= 0 || u >= 1) return {}
  return { d: leaf(Math.cos(Math.PI * easeInOut(u))) }
}

/**
 * Two leaves turn over the spine one after the other. Each lifts off the right page, narrows to
 * a line on the spine and opens out onto the left page, where it lies exactly on it. A leaf is a
 * bare point while it isn't turning, which draws nothing.
 */
export const book = defineAnimatedIcon({
  parts: {
    book: [
      "M3 19a9 9 0 0 1 9 0a9 9 0 0 1 9 0",
      "M3 6a9 9 0 0 1 9 0a9 9 0 0 1 9 0",
      "M3 6l0 13",
      "M12 6l0 13",
      "M21 6l0 13",
    ],
    leaf1: ["M12 6"],
    leaf2: ["M12 6"],
  },
  duration: STAGGER_MS + LEAF_MS + 40,
  pose: (t) => ({ leaf1: turning(t, 0), leaf2: turning(t, STAGGER_MS) }),
})
