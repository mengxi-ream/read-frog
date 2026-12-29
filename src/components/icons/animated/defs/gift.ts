import { defineAnimatedIcon, easeOut, settle } from "../engine"

/**
 * The lid and bow lift, tilt and drop back. Tabler draws the ribbon as one line through lid and
 * box; it is cut where they meet so its top can go up with the lid.
 */
function lift(t: number) {
  if (t < 240) return easeOut(t / 240)
  return t < 320 ? 1 : settle((t - 320) / 1000, 2.4, 0.42)
}

export const gift = defineAnimatedIcon({
  parts: {
    box: ["M19 12v7a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-7", "M12 12v9"],
    lid: [
      "M3 9a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1l0 -2",
      "M12 8v4",
      "M7.5 8a2.5 2.5 0 0 1 0 -5a4.8 8 0 0 1 4.5 5a4.8 8 0 0 1 4.5 -5a2.5 2.5 0 0 1 0 5",
    ],
  },
  duration: 1150,
  pose: (t) => {
    const up = lift(t)
    return { lid: { y: -1.45 * up, r: -4 * up, ox: 12, oy: 10 } }
  },
})
