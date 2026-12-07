import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

/**
 * Line icons all draw with Tabler's stroke of 2, at every size: no icon picks its own width.
 * Icon drawings in src/components/icons set the 2 themselves and are left out.
 */
const SRC = path.resolve(__dirname, "../../..")
const ICON_DRAWINGS = path.resolve(__dirname, "..")

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory())
      return entry.name === "__tests__" || full === ICON_DRAWINGS ? [] : sourceFiles(full)
    return /\.tsx?$/.test(entry.name) ? [full] : []
  })
}

/**
 * An icon element: `<Icon …/>`, `<IconPlus …/>`, `<TranslateIcon …/>`, `<FeedbackIcon …/>`.
 * `=>` inside an attribute doesn't end it.
 */
const ICON_ELEMENT = /<(?:Icon\w*|\w+Icon)\b(?=[\s/>])(?:=>|[^>])*>/gs
/** `strokeWidth=…`, Tabler's width prop `stroke={2.6}` or `stroke="2"`, or a `stroke-…` class. */
const OWN_STROKE =
  /\bstrokeWidth=|\bstroke=(?:\{(?!["'`])|["']\d)|(?<![\w-])stroke-(?:\[[^\]]*\]|\d)/
/** A width in a props object spread onto icons, such as `{ className: "size-3.5", stroke: 1.75 }`. */
const OBJECT_STROKE = /\bstroke(?:Width)?\s*:\s*[\d.]+/g
const USES_ICONS = /from "(?:@tabler\/icons-react|@\/components\/icon)"/

describe("icon stroke width", () => {
  it("is never set on an icon", () => {
    const offenders = sourceFiles(SRC).flatMap((file) => {
      const source = readFileSync(file, "utf8")
      const where = (match: string) => `${path.relative(SRC, file)}: ${match.replace(/\s+/g, " ")}`
      return [
        ...[...source.matchAll(ICON_ELEMENT)]
          .filter(([element]) => OWN_STROKE.test(element))
          .map(([element]) => where(element)),
        ...(USES_ICONS.test(source)
          ? [...source.matchAll(OBJECT_STROKE)].map(([match]) => where(match))
          : []),
      ]
    })

    expect(offenders).toEqual([])
  })
})
