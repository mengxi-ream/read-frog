import type { AnimatedIconDef, PartPose } from "../engine"
import { describe, expect, it } from "vitest"
import * as defs from "../defs"

const ICONS = Object.entries(defs) as [string, AnimatedIconDef][]
const STEP_MS = 5

/** Points along an SVG path, enough to bound it: segment ends, and samples along curves and arcs. */
function samplePath(d: string): [number, number][] {
  const tokens = d.match(/[a-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []
  const ARGS: Record<string, number> = {
    m: 2,
    l: 2,
    h: 1,
    v: 1,
    c: 6,
    s: 4,
    q: 4,
    t: 2,
    a: 7,
    z: 0,
  }
  const points: [number, number][] = []
  let x = 0
  let y = 0
  let startX = 0
  let startY = 0
  let i = 0
  let cmd = ""
  while (i < tokens.length) {
    if (/[a-z]/i.test(tokens[i]!)) cmd = tokens[i++]!
    const lower = cmd.toLowerCase()
    const rel = cmd === lower
    const a = tokens.slice(i, i + ARGS[lower]!).map(Number)
    i += ARGS[lower]!
    const ox = rel ? x : 0
    const oy = rel ? y : 0
    if (lower === "z") {
      x = startX
      y = startY
      continue
    }
    if (lower === "h") x = ox + a[0]!
    else if (lower === "v") y = oy + a[0]!
    else if (lower === "c" || lower === "s" || lower === "q") {
      const pts = [] as number[]
      for (let k = 0; k < a.length; k += 2) pts.push(ox + a[k]!, oy + a[k + 1]!)
      // Control points bound a Bézier curve, so they bound the stroke too.
      for (let k = 0; k < pts.length; k += 2) points.push([pts[k]!, pts[k + 1]!])
      x = pts.at(-2)!
      y = pts.at(-1)!
    } else if (lower === "a") {
      const [rx, ry, , large, sweep, ex, ey] = a as [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ]
      const tx = ox + ex
      const ty = oy + ey
      points.push(...sampleArc(x, y, rx, ry, large, sweep, tx, ty))
      x = tx
      y = ty
    } else {
      x = ox + a[0]!
      y = oy + a[1]!
      if (lower === "m") {
        startX = x
        startY = y
        cmd = rel ? "l" : "L"
      }
    }
    points.push([x, y])
  }
  return points
}

/** An unrotated elliptical arc, sampled from its centre (SVG 1.1, appendix F.6.5). */
function sampleArc(
  x1: number,
  y1: number,
  rx: number,
  ry: number,
  large: number,
  sweep: number,
  x2: number,
  y2: number,
) {
  const dx = (x1 - x2) / 2
  const dy = (y1 - y2) / 2
  const scale = Math.max(1, Math.sqrt((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry)))
  rx *= scale
  ry *= scale
  const num = rx * rx * ry * ry - rx * rx * dy * dy - ry * ry * dx * dx
  const den = rx * rx * dy * dy + ry * ry * dx * dx
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den))
  const cx = (k * rx * dy) / ry + (x1 + x2) / 2
  const cy = (-k * ry * dx) / rx + (y1 + y2) / 2
  const start = Math.atan2((y1 - cy) / ry, (x1 - cx) / rx)
  let sweepAngle = Math.atan2((y2 - cy) / ry, (x2 - cx) / rx) - start
  if (sweep && sweepAngle < 0) sweepAngle += Math.PI * 2
  if (!sweep && sweepAngle > 0) sweepAngle -= Math.PI * 2
  return Array.from({ length: 33 }, (_, n): [number, number] => {
    const t = start + (sweepAngle * n) / 32
    return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)]
  })
}

function place([px, py]: [number, number], pose: PartPose): [number, number] {
  const { x = 0, y = 0, r = 0, s = 1, sx = 1, sy = 1, ox = 12, oy = 12 } = pose
  const u = (px - ox) * s * sx
  const v = (py - oy) * s * sy
  const rad = (r * Math.PI) / 180
  return [
    ox + x + u * Math.cos(rad) - v * Math.sin(rad),
    oy + y + u * Math.sin(rad) + v * Math.cos(rad),
  ]
}

describe.each(ICONS)("%s", (_, icon) => {
  const partNames = Object.keys(icon.parts)

  it("draws in the accent only parts it has", () => {
    expect((icon.accent ?? []).filter((part) => !partNames.includes(part))).toEqual([])
  })

  it("poses only its own parts, with sane values", () => {
    const problems: string[] = []
    for (let t = 0; t <= icon.duration; t += STEP_MS) {
      for (const [part, pose] of Object.entries(icon.pose(t))) {
        if (!partNames.includes(part)) problems.push(`${t} ms: no part "${part}"`)
        for (const [key, value] of Object.entries(pose!)) {
          if (typeof value === "number" && !Number.isFinite(value))
            problems.push(`${t} ms: ${part}.${key} is ${value}`)
        }
        if ((pose!.w ?? 0) < 0 || (pose!.a ?? 0) < 0) problems.push(`${t} ms: ${part} below 0`)
      }
    }
    expect(problems).toEqual([])
  })

  it("ends where it started, so the reset after the last frame doesn't show", () => {
    const end = icon.pose(icon.duration - STEP_MS)
    for (const pose of Object.values(end)) {
      const { x = 0, y = 0, r = 0, s = 1, sx = 1, sy = 1, w = 1, a = 1 } = pose!
      expect(Math.abs(x) + Math.abs(y)).toBeLessThan(0.1)
      expect(Math.abs(r)).toBeLessThan(2)
      expect(Math.abs(s * sx - 1) + Math.abs(s * sy - 1)).toBeLessThan(0.03)
      expect(w).toBeGreaterThan(0.98)
      expect(a).toBeGreaterThan(0.98)
    }
  })

  it("keeps every frame's ink inside the 24 box, where the SVG would clip it", () => {
    let lo = Number.POSITIVE_INFINITY
    let hi = Number.NEGATIVE_INFINITY
    for (let t = 0; t <= icon.duration; t += STEP_MS) {
      const frame = icon.pose(t)
      for (const [part, paths] of Object.entries<readonly string[]>(icon.parts)) {
        const pose = frame[part] ?? {}
        if (pose.a === 0 || pose.w === 0) continue
        for (const d of pose.d ? [pose.d] : paths) {
          for (const point of samplePath(d)) {
            const [px, py] = place(point, pose)
            lo = Math.min(lo, px, py)
            hi = Math.max(hi, px, py)
          }
        }
      }
    }
    // Stroke 2 reaches 1 past the path.
    expect(lo - 1).toBeGreaterThanOrEqual(-0.05)
    expect(hi + 1).toBeLessThanOrEqual(24.05)
  })
})
