import type { SubtitlesFragment } from "../types"
import { describe, expect, it } from "vitest"
import { buildTranscript, formatTimestamp } from "../transcript"

function cue(text: string, start: number, end: number, translation?: string): SubtitlesFragment {
  return { text, start, end, ...(translation && { translation }) }
}

const SOURCE = [cue("one", 0, 1000), cue("two", 2000, 3000), cue("three", 4000, 5000)]

describe("buildTranscript", () => {
  it("pairs a translation with its own line", () => {
    const lines = buildTranscript(SOURCE, [cue("two", 2000, 3000, "二")])

    expect(lines.map((l) => l.translation)).toEqual([undefined, "二", undefined])
  })

  it("keeps every source line when nothing is translated yet", () => {
    const lines = buildTranscript(SOURCE, [])

    expect(lines.map((l) => l.text)).toEqual(["one", "two", "three"])
    expect(lines.every((l) => l.translation === undefined)).toBe(true)
  })

  it("does not give a line the translation of another that starts with it", () => {
    const lines = buildTranscript(SOURCE, [cue("two three", 2000, 5000, "二三")])

    expect(lines.every((l) => l.translation === undefined)).toBe(true)
  })

  it("ignores translated cues that carry no translation", () => {
    const lines = buildTranscript(SOURCE, [cue("two", 2000, 3000)])

    expect(lines[1]!.translation).toBeUndefined()
  })

  it("drops a translation that repeats its source line", () => {
    const lines = buildTranscript(SOURCE, [cue("two", 2000, 3000, "two")])

    expect(lines[1]!.translation).toBeUndefined()
  })
})

describe("formatTimestamp", () => {
  it("pads the seconds but not the leading minutes", () => {
    expect(formatTimestamp(9_000)).toBe("0:09")
    expect(formatTimestamp(75_000)).toBe("1:15")
  })

  it("widens to hours only once the video reaches one", () => {
    expect(formatTimestamp(3_599_000)).toBe("59:59")
    expect(formatTimestamp(3_671_000)).toBe("1:01:11")
  })
})
