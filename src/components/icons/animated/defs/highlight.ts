import { defineAnimatedIcon, drawn, press } from "../engine"

/** The marker presses down and the ink mark draws out under it. */
export const highlight = defineAnimatedIcon({
  parts: {
    marker: [
      "M3 19h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4",
      "M12.5 5.5l4 4",
      "M4.5 13.5l4 4",
    ],
    ink: ["M13 19h8v-4h-4z"],
  },
  accent: ["ink"],
  duration: 950,
  pose: (t) => {
    const down = 0.9 * press(t, 90, 2.2, 0.45)
    return { marker: { x: down, y: down }, ink: drawn(t, 90, 440) }
  },
})
