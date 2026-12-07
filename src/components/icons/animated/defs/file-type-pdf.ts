import { defineAnimatedIcon, written } from "../engine"

/** The page stays; P, D and F are written one stroke at a time. */
export const fileTypePdf = defineAnimatedIcon({
  parts: {
    fold: ["M14 3v4a1 1 0 0 0 1 1h4"],
    page: ["M5 12v-7a2 2 0 0 1 2 -2h7l5 5v4"],
    pStem: ["M5 15v6"],
    pBowl: ["M5 15h1.5a1.5 1.5 0 0 1 0 3h-1.5"],
    dStem: ["M11 15v6"],
    dBowl: ["M11 15h1a2 2 0 0 1 2 2v2a2 2 0 0 1 -2 2h-1"],
    fTop: ["M20 15h-3v6"],
    fBar: ["M17 18h2"],
  },
  duration: 5 * 135 + 340,
  pose: (t) => written(t, ["pStem", "pBowl", "dStem", "dBowl", "fTop", "fBar"], 135, 300),
})
