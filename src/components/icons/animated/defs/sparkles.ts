import { defineAnimatedIcon, easeOut, kick, pop, press } from "../engine"

/** The small stars blink out and pop back one after the other while the big one twinkles. */
function blink(t: number) {
  if (t <= 0) return 1
  return t < 100 ? 1 - easeOut(t / 100) : pop(t - 100, 2.6, 0.38)
}

export const sparkles = defineAnimatedIcon({
  parts: {
    big: ["M9 18a6 6 0 0 1 6 -6a6 6 0 0 1 -6 -6a6 6 0 0 1 -6 6a6 6 0 0 1 6 6"],
    top: ["M16 6a2 2 0 0 1 2 2a2 2 0 0 1 2 -2a2 2 0 0 1 -2 -2a2 2 0 0 1 -2 2"],
    bottom: ["M16 18a2 2 0 0 1 2 2a2 2 0 0 1 2 -2a2 2 0 0 1 -2 -2a2 2 0 0 1 -2 2"],
  },
  duration: 1050,
  pose: (t) => ({
    big: { s: 1 - 0.2 * press(t, 110, 2.2, 0.42), r: 10 * kick(t / 1000, 1.5, 0.5), ox: 9, oy: 12 },
    top: { s: blink(t - 60), ox: 18, oy: 6 },
    bottom: { s: blink(t - 210), ox: 18, oy: 18 },
  }),
})
