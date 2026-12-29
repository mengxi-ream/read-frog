import { defineAnimatedIcon, kick } from "../engine"

/** Nudges the way it points. */
export const chevronLeft = defineAnimatedIcon({
  parts: {
    chevron: ["M15 6l-6 6l6 6"],
  },
  duration: 700,
  pose: (t) => ({ chevron: { x: -1.8 * kick(t / 1000, 2.2, 0.45) } }),
})
