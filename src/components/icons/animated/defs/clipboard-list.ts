import { defineAnimatedIcon, drawn, pop } from "../engine"

/** The checklist's rows tick in one by one. */
export const clipboardList = defineAnimatedIcon({
  parts: {
    board: ["M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2"],
    clip: ["M9 5a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2"],
    dot1: ["M9 12l.01 0"],
    line1: ["M13 12l2 0"],
    dot2: ["M9 16l.01 0"],
    line2: ["M13 16l2 0"],
  },
  duration: 950,
  pose: (t) => ({
    dot1: { s: pop(t, 2.6, 0.35), ox: 9, oy: 12 },
    line1: drawn(t, 90, 220),
    dot2: { s: pop(t - 230, 2.6, 0.35), ox: 9, oy: 16 },
    line2: drawn(t, 320, 220),
  }),
})
