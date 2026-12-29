import { defineAnimatedIcon, press } from "../engine"

/** Pressed like a key. */
export const command = defineAnimatedIcon({
  parts: {
    key: ["M7 9a2 2 0 1 1 2 -2v10a2 2 0 1 1 -2 -2h10a2 2 0 1 1 -2 2v-10a2 2 0 1 1 2 2h-10"],
  },
  duration: 800,
  pose: (t) => ({ key: { s: 1 - 0.2 * press(t, 80, 2.4, 0.4) } }),
})
