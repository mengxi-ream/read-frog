import { defineAnimatedIcon, kick, press } from "../engine"

/**
 * A manga page with a speech bubble over its corner, drawn for Read Frog on Tabler's grid
 * (stroke 2, round caps): the bubble pops from its tail.
 */
export const manga = defineAnimatedIcon({
  parts: {
    page: [
      "M17 7.6v-3.6a1 1 0 0 0 -1 -1h-12a1 1 0 0 0 -1 1v16a1 1 0 0 0 1 1h3.6l.7 -11.8",
      "M3 10l14 -2.4",
    ],
    bubble: ["M12.77 18.14 A4.5 4.0 0 1 1 14.25 19.36 L12.60 21.10 Z"],
  },
  accent: ["bubble"],
  duration: 850,
  pose: (t) => ({
    bubble: {
      s: 1 - 0.18 * press(t, 90, 2.3, 0.4),
      r: -4 * kick(t / 1000 - 0.09, 2.3, 0.45),
      ox: 12.6,
      oy: 21.1,
    },
  }),
})
