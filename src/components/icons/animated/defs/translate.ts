import { defineAnimatedIcon, drawn } from "../engine"

/**
 * Remix Icon's `translate` (中, A and two corner arrows) redrawn as strokes on the centre lines
 * of its filled bands: it looks the same, sits with the Tabler line icons and can be drawn on.
 * The arrows draw from 中 toward A, then A is written.
 */
export const translate = defineAnimatedIcon({
  parts: {
    box: ["M3 5h8v5h-8z"],
    stem: ["M7 3v10"],
    arrowTop: ["M15 4h2a3 3 0 0 1 3 3v1"],
    arrowBottom: ["M4 16v1a3 3 0 0 0 3 3h2"],
    aLegs: ["M13.4 20l3.6 -9l3.6 9"],
    aBar: ["M14.6 17h4.8"],
  },
  duration: 700,
  pose: (t) => ({
    arrowTop: drawn(t, 0, 340),
    arrowBottom: drawn(t, 0, 340),
    aLegs: drawn(t, 170, 320),
    aBar: drawn(t, 420, 220),
  }),
})
