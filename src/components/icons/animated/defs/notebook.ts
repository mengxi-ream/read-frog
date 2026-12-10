import { defineAnimatedIcon, written } from "../engine"

/** Notes taken: the two lines on the page are written one after the other. */
export const notebook = defineAnimatedIcon({
  parts: {
    cover: [
      "M6 4h11a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-11a1 1 0 0 1 -1 -1v-14a1 1 0 0 1 1 -1m3 0v18",
    ],
    line1: ["M13 8l2 0"],
    line2: ["M13 12l2 0"],
  },
  duration: 180 + 260 + 40,
  pose: (t) => written(t, ["line1", "line2"], 180, 260),
})
