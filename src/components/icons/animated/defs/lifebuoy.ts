import { defineAnimatedIcon, settle } from "../engine"

const TURN_MS = 1000

/**
 * The ring spins a quarter turn, the way one thrown does, and springs to a stop. A quarter turn
 * brings each strap onto the next one's place and the circles look the same at any angle, so the
 * last frame is the ring at rest.
 */
export const lifebuoy = defineAnimatedIcon({
  parts: {
    rings: ["M8 12a4 4 0 1 0 8 0a4 4 0 1 0 -8 0", "M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"],
    straps: [
      "M15 15l3.35 3.35",
      "M9 15l-3.35 3.35",
      "M5.65 5.65l3.35 3.35",
      "M18.35 5.65l-3.35 3.35",
    ],
  },
  duration: TURN_MS + 40,
  pose: (t) => {
    if (t <= 0 || t >= TURN_MS) return {}
    return { straps: { r: 90 * (1 - settle(t / 1000, 1.5, 0.55)) } }
  },
})
