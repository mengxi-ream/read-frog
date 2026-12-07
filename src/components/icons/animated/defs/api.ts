import { defineAnimatedIcon, written } from "../engine"

/** A, P and I written one stroke at a time, each stroke the way a hand goes. */
export const api = defineAnimatedIcon({
  parts: {
    aArch: ["M4 16v-5.5a2.5 2.5 0 0 1 5 0v5.5"],
    aBar: ["M4 13h5"],
    pStem: ["M12 8v8"],
    pBowl: ["M12 8h3a2 2 0 0 1 2 2v1a2 2 0 0 1 -2 2h-3"],
    i: ["M20 8v8"],
  },
  duration: 4 * 140 + 340,
  pose: (t) => written(t, ["aArch", "aBar", "pStem", "pBowl", "i"], 140, 300),
})
