import { defineAnimatedIcon, press } from "../engine"

const TAP_GAP_MS = 110

/** A key sinking under a tap and springing back, around its own centre. */
function tap(t: number, at: number, x: number, y: number) {
  return { s: 1 - 0.75 * press(t - at, 60, 3, 0.5), ox: x, oy: y }
}

/** Typing: four keys are tapped one after another, then the space bar goes down. */
export const keyboard = defineAnimatedIcon({
  parts: {
    body: ["M2 8a2 2 0 0 1 2 -2h16a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-16a2 2 0 0 1 -2 -2l0 -8"],
    k1: ["M6 10l0 .01"],
    k2: ["M10 10l0 .01"],
    k3: ["M14 10l0 .01"],
    k4: ["M18 10l0 .01"],
    k5: ["M6 14l0 .01"],
    k6: ["M18 14l0 .01"],
    space: ["M10 14l4 .01"],
  },
  duration: 4 * TAP_GAP_MS + 520,
  pose: (t) => ({
    k2: tap(t, 0, 10, 10),
    k4: tap(t, TAP_GAP_MS, 18, 10),
    k1: tap(t, 2 * TAP_GAP_MS, 6, 10),
    k3: tap(t, 3 * TAP_GAP_MS, 14, 10),
    space: { y: 0.9 * press(t - 4 * TAP_GAP_MS, 80, 2.6, 0.45) },
  }),
})
