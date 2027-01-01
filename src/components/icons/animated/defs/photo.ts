import { defineAnimatedIcon, drawn, kick } from "../engine"

/** The hills are drawn, and the sun jumps over them. */
export const photo = defineAnimatedIcon({
  parts: {
    frame: ["M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12"],
    hills: [
      "M3 16l5 -5c.928 -.893 2.072 -.893 3 0l5 5",
      "M14 14l1 -1c.928 -.893 2.072 -.893 3 0l3 3",
    ],
    sun: ["M15 8h.01"],
  },
  accent: ["hills", "sun"],
  duration: 900,
  pose: (t) => ({
    hills: drawn(t, 0, 520),
    sun: { y: -1.6 * kick((t - 260) / 1000, 1.9, 0.5) },
  }),
})
