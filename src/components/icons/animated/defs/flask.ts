import { clamp, defineAnimatedIcon } from "../engine"

/** Swirled about its neck, like shaking a flask. */
export const flask = defineAnimatedIcon({
  parts: {
    flask: [
      "M9 3l6 0",
      "M10 9l4 0",
      "M10 3v6l-4 11a.7 .7 0 0 0 .5 1h11a.7 .7 0 0 0 .5 -1l-4 -11v-6",
    ],
  },
  duration: 1000,
  pose: (t) => {
    const sec = t / 1000
    const swing = Math.exp(-sec * 3.6) * clamp(sec / 0.05)
    return { flask: { r: 9 * swing * Math.sin(Math.PI * 2 * 2.6 * sec), ox: 12, oy: 3 } }
  },
})
