import { defineAnimatedIcon } from "../engine"

/** The megaphone kicks twice, and each kick pushes the sound wave out. */
function bump(t: number, start: number, ms: number) {
  const u = (t - start) / ms
  return u > 0 && u < 1 ? Math.sin(Math.PI * u) : 0
}

export const speakerphone = defineAnimatedIcon({
  parts: {
    megaphone: [
      "M10 8v11a1 1 0 0 1 -1 1h-1a1 1 0 0 1 -1 -1v-5",
      "M12 8l4.524 -3.77a.9 .9 0 0 1 1.476 .692v12.156a.9 .9 0 0 1 -1.476 .692l-4.524 -3.77h-8a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h8",
    ],
    wave: ["M18 8a3 3 0 0 1 0 6"],
  },
  duration: 820,
  pose: (t) => {
    const push = bump(t, 40, 280) + 0.8 * bump(t, 310, 280)
    return {
      megaphone: {
        s: 1 + 0.07 * bump(t, 0, 220) ** 2 + 0.05 * bump(t, 270, 220) ** 2,
        ox: 4,
        oy: 12,
      },
      wave: { x: 1.3 * push, a: 1 - 0.55 * push },
    }
  },
})
