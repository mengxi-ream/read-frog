import type { PartPose } from "../engine"
import { defineAnimatedIcon, there } from "../engine"

/** Each knob slides along its track and springs back; the track gives way around it. */
const ROWS = [
  { y: 6, at: 14, to: 8 },
  { y: 12, at: 8, to: 14 },
  { y: 18, at: 17, to: 11 },
] as const

const round = (v: number) => +v.toFixed(3)
const knob = (x: number, y: number) => `M${round(x - 2)} ${y}a2 2 0 1 0 4 0a2 2 0 1 0 -4 0`
const leftTrack = (x: number, y: number) => `M4 ${y}H${round(x - 2)}`
const rightTrack = (x: number, y: number) => `M${round(x + 2)} ${y}H20`

export const adjustmentsHorizontal = defineAnimatedIcon<string>({
  // Tracks first: a knob in another colour than its track has to cover the track's round caps.
  parts: Object.fromEntries([
    ...ROWS.flatMap(({ y, at }, i) => [
      [`left${i}`, [leftTrack(at, y)]],
      [`right${i}`, [rightTrack(at, y)]],
    ]),
    ...ROWS.map(({ y, at }, i) => [`knob${i}`, [knob(at, y)]]),
  ]),
  accent: ROWS.map((_, i) => `knob${i}`),
  duration: 1150,
  pose(t) {
    const pose: Record<string, PartPose> = {}
    ROWS.forEach(({ y, at, to }, i) => {
      const x = at + (to - at) * there(t - i * 70, 260, 2, 0.5)
      pose[`knob${i}`] = { d: knob(x, y) }
      // A track squeezed to nothing would still show its round caps as a dot.
      pose[`left${i}`] = { d: leftTrack(x, y), a: x - 6 < 0.05 ? 0 : 1 }
      pose[`right${i}`] = { d: rightTrack(x, y), a: 18 - x < 0.05 ? 0 : 1 }
    })
    return pose
  },
})
