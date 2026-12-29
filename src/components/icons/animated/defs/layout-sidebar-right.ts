import { clamp, defineAnimatedIcon, there } from "../engine"

const FRAME = "M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12"
const DIVIDER = "M15 4l0 16"
/** The divider rests at x 15; shut, it would lie on the frame's right side at 20. */
const TRAVEL = 4
const SHUT_MS = 200

/** 0 open (rest), 1 shut; the spring back takes it a little past 0, the panel opening wide. */
const shut = (t: number) => there(t, SHUT_MS, 2.2, 0.5)
/** Fades out as it nears the frame, where it would only thicken the right side. */
const dividerAlpha = (dx: number) => clamp((TRAVEL - dx) / 1.5)

/** The panel slides shut against the right side, then springs back out past where it rests. */
export const layoutSidebarRight = defineAnimatedIcon({
  parts: { frame: [FRAME], divider: [DIVIDER] },
  accent: ["divider"],
  duration: 950,
  pose: (t) => {
    const dx = TRAVEL * shut(t)
    return { divider: { x: dx, a: dividerAlpha(dx) } }
  },
})
