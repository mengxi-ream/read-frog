import { defineAnimatedIcon, written } from "../engine"

/** The page stays; its lines are written one after another, as a translation fills it in. */
export const fileText = defineAnimatedIcon({
  parts: {
    fold: ["M14 3v4a1 1 0 0 0 1 1h4"],
    page: ["M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2"],
    shortLine: ["M9 9l1 0"],
    middleLine: ["M9 13l6 0"],
    bottomLine: ["M9 17l6 0"],
  },
  accent: ["shortLine", "middleLine", "bottomLine"],
  duration: 2 * 150 + 340,
  pose: (t) => written(t, ["shortLine", "middleLine", "bottomLine"], 150, 300),
})
