import type { SubtitlesFragment } from "./types"

type Line = Pick<SubtitlesFragment, "start" | "end" | "text">

/**
 * A line is the same one in another cut when it is said at the same time in the same words. Its
 * start alone does not tell: both cuts can have a line that starts there.
 */
export function isSameLine(a: Line, b: Line): boolean {
  return a.start === b.start && a.end === b.end && a.text === b.text
}

/** One string for each line `isSameLine` tells apart. */
export function lineKey({ start, end, text }: Line): string {
  return `${start}\0${end}\0${text}`
}
