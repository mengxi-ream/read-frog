import { defineAnimatedIcon, there } from "../engine"

/** The two layers slide apart and snap back together. */
export const layersIntersect = defineAnimatedIcon({
  parts: {
    back: ["M8 6a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2l0 -8"],
    front: ["M4 10a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2l0 -8"],
  },
  duration: 1000,
  pose: (t) => {
    const apart = 1.6 * there(t, 200, 2.2, 0.5)
    return { back: { x: apart, y: -apart }, front: { x: -apart, y: apart } }
  },
})
