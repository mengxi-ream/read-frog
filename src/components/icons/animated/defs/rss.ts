import { clamp, defineAnimatedIcon } from "../engine"

/** Everything dims, then the dot and each wave light up in turn. */
const DIM_MS = 110
const STEP_MS = 150

export const rss = defineAnimatedIcon({
  parts: {
    dot: ["M4 19a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"],
    near: ["M4 11a9 9 0 0 1 9 9"],
    far: ["M4 4a16 16 0 0 1 16 16"],
  },
  duration: DIM_MS + 2 * STEP_MS + 160,
  pose: (t) => {
    const lit = (i: number) =>
      t < DIM_MS ? 1 - 0.75 * (t / DIM_MS) : 0.25 + 0.75 * clamp((t - DIM_MS - i * STEP_MS) / 120)
    return { dot: { a: lit(0) }, near: { a: lit(1) }, far: { a: lit(2) } }
  },
})
