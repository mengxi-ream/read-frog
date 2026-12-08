import { clamp, defineAnimatedIcon, easeInOut } from "../engine"

const DEG = Math.PI / 180
/** Longitude of the two meridians at rest. At 30° the next one along sits exactly on the rim. */
const LON = 30
const TURN_MS = 860

/**
 * A meridian at `lon`: half an ellipse from pole to pole, as wide as the sine of its longitude,
 * so the stroke keeps its width as it turns (scaling the path would thin it).
 */
function meridian(lon: number) {
  const w = 9 * Math.sin(lon * DEG)
  if (Math.abs(w) < 0.01) return "M12 3v18"
  return `M12 3A${Math.abs(w).toFixed(3)} 9 0 0 ${w > 0 ? 1 : 0} 12 21`
}

/**
 * Fades out on the way to the rim, gone just before it: lying on the rim it would only thicken
 * the outline.
 */
const visible = (lon: number) => clamp((85 - Math.abs(lon)) / 25)

/**
 * The globe turns east by one meridian spacing: the east meridian goes over the rim, the west
 * one takes its place, and a third comes round the western rim into the west one's place, so the
 * last frame is the resting globe. The third is a bare point at rest, which draws nothing.
 */
export const world = defineAnimatedIcon({
  parts: {
    globe: ["M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0"],
    latitudes: ["M3.6 9h16.8", "M3.6 15h16.8"],
    west: ["M12 3a4.5 9 0 0 0 0 18"],
    east: ["M12 3a4.5 9 0 0 1 0 18"],
    back: ["M12 3"],
  },
  duration: TURN_MS + 40,
  pose: (t) => {
    if (t <= 0 || t >= TURN_MS) return {}
    const turned = 2 * LON * easeInOut(t / TURN_MS)
    const at = (lon: number) => ({ d: meridian(lon), a: visible(lon) })
    return { west: at(-LON + turned), east: at(LON + turned), back: at(-3 * LON + turned) }
  },
})
