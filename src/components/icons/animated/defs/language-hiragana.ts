import { defineAnimatedIcon, drawn } from "../engine"

/** あ and A written in stroke order. */
export const languageHiragana = defineAnimatedIcon({
  parts: {
    bar: ["M4 5h7"],
    stem: ["M7 4c0 4.846 0 7 .5 8"],
    loop: [
      "M10 8.5c0 2.286 -2 4.5 -3.5 4.5s-2.5 -1.135 -2.5 -2c0 -2 1 -3 3 -3s5 .57 5 2.857c0 1.524 -.667 2.571 -2 3.143",
    ],
    aLegs: ["M12 20l4 -9l4 9"],
    aBar: ["M12.9 18h6.2"],
  },
  duration: 4 * 140 + 420,
  pose: (t) => ({
    bar: drawn(t, 0, 260),
    stem: drawn(t, 140, 260),
    loop: drawn(t, 280, 380),
    aLegs: drawn(t, 420, 300),
    aBar: drawn(t, 560, 220),
  }),
})
