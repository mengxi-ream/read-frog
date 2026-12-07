import { defineAnimatedIcon, there } from "../engine"

/** The needle drops back to zero and springs up to where it was. */
export const gauge = defineAnimatedIcon({
  parts: {
    ring: ["M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"],
    scale: ["M7 12a5 5 0 0 1 5 -5"],
    hub: ["M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"],
    needle: ["M13.41 10.59l2.59 -2.59"],
  },
  duration: 1150,
  pose: (t) => ({ needle: { r: -135 * there(t, 220, 1.6, 0.5) } }),
})
