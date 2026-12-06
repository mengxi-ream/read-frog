import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

/**
 * Line icons all draw with Tabler's stroke of 2, at every size: no icon picks its own width.
 * Icon drawings in src/components/icons set the 2 themselves and are left out.
 */
const SRC = path.resolve(__dirname, "../../..")
const ICON_DRAWINGS = path.resolve(__dirname, "..")

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory())
      return entry.name === "__tests__" || full === ICON_DRAWINGS ? [] : tsxFiles(full)
    return entry.name.endsWith(".tsx") ? [full] : []
  })
}

/** An icon element: `<Icon …/>`, `<IconPlus …/>`, `<TranslateIcon …/>`, `<FeedbackIcon …/>`. */
const ICON_ELEMENT = /<(?:Icon\w*|\w+Icon)\b(?=[\s/>])[^>]*>/gs
const OWN_STROKE = /\bstrokeWidth=|(?<![\w-])stroke-(?:\[[^\]]*\]|\d)/

describe("icon stroke width", () => {
  it("is never set on an icon", () => {
    const offenders = tsxFiles(SRC).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(ICON_ELEMENT)]
        .filter(([element]) => OWN_STROKE.test(element))
        .map(([element]) => `${path.relative(SRC, file)}: ${element.replace(/\s+/g, " ")}`),
    )

    expect(offenders).toEqual([])
  })
})
