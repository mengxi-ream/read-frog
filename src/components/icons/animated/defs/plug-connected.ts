import { defineAnimatedIcon, there } from "../engine"

const PULL = 1.4

/**
 * Plugged in again: the plug, its prongs with it, and the socket pull apart along their line, then
 * spring back together.
 */
export const plugConnected = defineAnimatedIcon({
  parts: {
    plug: ["M7 12l5 5l-1.5 1.5a3.536 3.536 0 1 1 -5 -5l1.5 -1.5", "M3 21l2.5 -2.5"],
    prongs: ["M10 11l-2 2", "M13 14l-2 2"],
    socket: ["M17 12l-5 -5l1.5 -1.5a3.536 3.536 0 1 1 5 5l-1.5 1.5", "M18.5 5.5l2.5 -2.5"],
  },
  duration: 820,
  pose: (t) => {
    const out = PULL * there(t, 170, 2.2, 0.5)
    return {
      plug: { x: -out, y: out },
      prongs: { x: -out, y: out },
      socket: { x: out, y: -out },
    }
  },
})
