import { defineAnimatedIcon, press, written } from "../engine"

/** The badge taps like a button and the two Cs are written in, as a caption line appears. */
export const badgeCc = defineAnimatedIcon({
  parts: {
    badge: ["M3 7a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-10"],
    c1: ["M10 10.5a1.5 1.5 0 0 0 -3 0v3a1.5 1.5 0 0 0 3 0"],
    c2: ["M17 10.5a1.5 1.5 0 0 0 -3 0v3a1.5 1.5 0 0 0 3 0"],
  },
  duration: 820,
  pose: (t) => ({
    badge: { s: 1 - 0.08 * press(t, 90, 2.4, 0.45) },
    ...written(t - 80, ["c1", "c2"], 170, 320),
  }),
})
