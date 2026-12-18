/**
 * Motion for icons drawn on Tabler's 24 grid. An icon is split into named parts, and its motion
 * is a pure function from time to how each part sits, so a frame can be computed (and tested)
 * without a browser. Every motion ends where it started.
 */

export interface PartPose {
  x?: number
  y?: number
  /** Degrees, clockwise. */
  r?: number
  s?: number
  sx?: number
  sy?: number
  /** Origin of r and s on the 24 grid; the centre when left out. */
  ox?: number
  oy?: number
  /** Share of each path drawn along its length, 0..1. */
  w?: number
  /** Opacity, 0..1. */
  a?: number
  /** Replaces the path data. Only for parts with a single path. */
  d?: string
}

export interface AnimatedIconDef<Part extends string = string> {
  /** Drawn in this order. A part's paths move together. */
  parts: Record<Part, readonly string[]>
  /**
   * The parts a coloured icon draws in the accent: the strokes that move. `IconSvg` marks them
   * `data-accent`, and only a place that colours them (the popup's tiles) shows a difference.
   */
  accent?: readonly Part[]
  /** Milliseconds. */
  duration: number
  pose: (t: number) => Partial<Record<Part, PartPose>>
}

/**
 * Part names come from the keys of `parts` alone: `NoInfer` keeps a pose that moves only some
 * parts from narrowing them. A pose that also names a part that isn't there still compiles, since
 * TypeScript allows extra keys in a returned object; __tests__/defs.test.ts catches it.
 */
export function defineAnimatedIcon<Part extends string>(def: {
  parts: Record<Part, readonly string[]>
  accent?: readonly NoInfer<Part>[]
  duration: number
  pose: (t: number) => Partial<Record<NoInfer<Part>, PartPose>>
}): AnimatedIconDef<Part> {
  return def
}

const TAU = Math.PI * 2

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
export const easeOut = (u: number) => 1 - (1 - clamp(u)) ** 3
export const easeInOut = (u: number) => {
  u = clamp(u)
  return u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2
}

/** A damped spring let go at 1: heads for 0 and swings a little past it. */
export function settle(sec: number, hz: number, damping: number) {
  if (sec <= 0) return 1
  const w = TAU * hz
  const wd = w * Math.sqrt(1 - damping * damping)
  return (
    Math.exp(-damping * w * sec) * (Math.cos(wd * sec) + ((damping * w) / wd) * Math.sin(wd * sec))
  )
}

/** A knock: up to 1, a small swing back, then still. */
export function kick(sec: number, hz: number, damping: number) {
  if (sec <= 0) return 0
  const w = TAU * hz
  const wd = w * Math.sqrt(1 - damping * damping)
  const tPeak = Math.atan(wd / (damping * w)) / wd
  const peak = Math.exp(-damping * w * tPeak) * Math.sin(wd * tPeak)
  return (Math.exp(-damping * w * sec) * Math.sin(wd * sec)) / peak
}

/** Out to 1 over `outMs`, then springs home. */
export function there(t: number, outMs: number, hz = 2.2, damping = 0.5) {
  if (t <= 0) return 0
  return t < outMs ? easeInOut(t / outMs) : settle((t - outMs) / 1000, hz, damping)
}

/** A quick dip to 1, then springs home. */
export function press(t: number, dipMs = 90, hz = 2.4, damping = 0.42) {
  if (t <= 0) return 0
  return t < dipMs ? easeOut(t / dipMs) : settle((t - dipMs) / 1000, hz, damping)
}

/** From nothing to 1, a little past it, and back. */
export function pop(t: number, hz = 2.6, damping = 0.4) {
  return t <= 0 ? 0 : 1 - settle(t / 1000, hz, damping)
}

/** A stroke drawn on from `start` over `ms`. */
export function drawn(t: number, start: number, ms: number): PartPose {
  return { w: easeOut((t - start) / ms) }
}

/** Strokes written one after another, like a hand writing letters. */
export function written<Part extends string>(
  t: number,
  parts: readonly Part[],
  gap: number,
  ms: number,
) {
  const pose: Partial<Record<Part, PartPose>> = {}
  parts.forEach((part, i) => {
    pose[part] = drawn(t, i * gap, ms)
  })
  return pose
}

const fmt = (v: number) => +v.toFixed(3)
const originalD = new WeakMap<SVGPathElement, string>()

/** Sets each part of a rendered icon to its pose; parts missing from `pose` go back to rest. */
export function applyPose(svg: SVGSVGElement, pose: Partial<Record<string, PartPose>>) {
  for (const g of svg.querySelectorAll<SVGGElement>("g[data-part]")) {
    const p = pose[g.dataset.part!] ?? {}
    const { x = 0, y = 0, r = 0, s = 1, sx = 1, sy = 1, ox = 12, oy = 12 } = p
    if (x || y || r || s !== 1 || sx !== 1 || sy !== 1) {
      g.setAttribute(
        "transform",
        `translate(${fmt(x + ox)} ${fmt(y + oy)}) rotate(${fmt(r)}) scale(${fmt(s * sx)} ${fmt(s * sy)}) translate(${-ox} ${-oy})`,
      )
    } else {
      g.removeAttribute("transform")
    }
    if (p.a === undefined) g.removeAttribute("opacity")
    else g.setAttribute("opacity", String(fmt(clamp(p.a))))

    for (const path of g.querySelectorAll("path")) {
      if (p.d !== undefined) {
        if (!originalD.has(path)) originalD.set(path, path.getAttribute("d") ?? "")
        path.setAttribute("d", p.d)
      } else if (originalD.has(path)) {
        path.setAttribute("d", originalD.get(path)!)
        originalD.delete(path)
      }
      if (p.w === undefined) {
        path.removeAttribute("pathLength")
        path.removeAttribute("stroke-dasharray")
        path.removeAttribute("stroke-opacity")
      } else {
        // A dash of length w, then a gap longer than the path. Hidden at 0, where a round cap
        // would still leave a dot.
        path.setAttribute("pathLength", "1")
        path.setAttribute("stroke-dasharray", `${fmt(clamp(p.w))} 2`)
        path.setAttribute("stroke-opacity", p.w < 0.004 ? "0" : "1")
      }
    }
  }
}

interface Run {
  def: AnimatedIconDef
  t: number
  last: number
  rate: number
}

/** A run cut short by another icon finishes this many times faster instead of jumping home. */
const HURRY = 5
const runs = new Map<SVGSVGElement, Run>()
const endedAt = new WeakMap<SVGSVGElement, number>()
let frameId = 0

function step(now: number) {
  frameId = 0
  for (const [svg, run] of runs) {
    run.t += (now - run.last) * run.rate
    run.last = now
    if (run.t >= run.def.duration) {
      applyPose(svg, {})
      runs.delete(svg)
      delete svg.dataset.playing
      endedAt.set(svg, now)
    } else {
      applyPose(svg, run.def.pose(run.t))
    }
  }
  if (runs.size > 0) frameId = requestAnimationFrame(step)
}

function prefersReducedMotion(svg: SVGSVGElement) {
  return (
    svg.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
  )
}

/**
 * Plays an icon's motion once. One icon moves at a time: any other still playing hurries to
 * its end. Does nothing while the icon is already playing, or when the system asks for less
 * motion.
 */
export function playIcon(svg: SVGSVGElement, def: AnimatedIconDef) {
  if (runs.has(svg) || prefersReducedMotion(svg)) return false
  for (const run of runs.values()) run.rate = HURRY
  runs.set(svg, { def, t: 0, last: performance.now(), rate: 1 })
  svg.dataset.playing = ""
  if (!frameId) frameId = requestAnimationFrame(step)
  return true
}

export function isIconPlaying(svg: SVGSVGElement) {
  return runs.has(svg)
}

/** Milliseconds since the icon last finished playing; Infinity if it never has. */
export function sinceIconPlayed(svg: SVGSVGElement) {
  const end = endedAt.get(svg)
  return end === undefined ? Number.POSITIVE_INFINITY : performance.now() - end
}
