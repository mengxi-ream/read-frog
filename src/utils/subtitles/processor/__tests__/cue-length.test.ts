import { describe, expect, it } from "vitest"
import { getTextLength } from "@/utils/subtitles/utils"
import { retimeCuesFromFragments } from "../ai-segmentation"
import { limitCueLength } from "../cue-length"

/** One fragment per word, 300 ms each, as word-level captions come. */
function wordFragments(text: string) {
  return text
    .split(" ")
    .map((word, index) => ({ text: word, start: index * 300, end: (index + 1) * 300 }))
}

describe("limitCueLength", () => {
  it("cuts a cue the model left too long where a clause starts, at the time that word is spoken", () => {
    const spoken =
      "we spent most of the first winter repairing the roof of the old barn and by the time spring came around there was nothing left in the budget for seeds"
    const fragments = wordFragments(spoken)
    const cues = limitCueLength(
      [{ text: `W${spoken.slice(1)}.`, start: 0, end: 9_000 }],
      fragments,
      "en",
    )

    expect(cues.map((cue) => cue.text)).toEqual([
      "We spent most of the first winter repairing the roof of the old barn",
      "and by the time spring came around there was nothing left in the budget for seeds.",
    ])
    expect(retimeCuesFromFragments(cues, fragments)?.map(({ start, end }) => [start, end])).toEqual(
      [
        [0, 14 * 300],
        [14 * 300, 30 * 300],
      ],
    )
  })

  it("keeps cutting until no cue is too long, also without punctuation or known words", () => {
    const spoken = Array.from({ length: 100 }, (_, index) => `ord${index}`).join(" ")

    const cues = limitCueLength(
      [{ text: spoken, start: 0, end: 30_000 }],
      wordFragments(spoken),
      "sv",
    )

    expect(cues.map((cue) => cue.text).join(" ")).toBe(spoken)
    expect(Math.max(...cues.map((cue) => getTextLength(cue.text, false)))).toBeLessThanOrEqual(24)
  })

  it("leaves a long caption whole, as nothing says when a word inside it is spoken", () => {
    const text =
      "ちょっと向こうの柱をやって、あとは雑魚を縛ったら、そのまま奥まで進んでもらって、最後に全員で集まりましょう。"
    const cue = { text, start: 0, end: 3_000 }

    expect(limitCueLength([cue], [cue], "ja")).toEqual([cue])
  })

  it("shares out a long cue's own time when the model changed the words", () => {
    const cues = limitCueLength(
      [
        {
          text: "The old barn's roof took us most of the winter to repair, and once spring had come there was no money left for the seeds we needed.",
          start: 1_000,
          end: 9_000,
        },
      ],
      wordFragments("we spent the winter on the roof"),
      "en",
    )

    expect(cues.map((cue) => cue.text)).toEqual([
      "The old barn's roof took us most of the winter to repair,",
      "and once spring had come there was no money left for the seeds we needed.",
    ])
    expect(cues[0]!.start).toBe(1_000)
    expect(cues[0]!.end).toBe(cues[1]!.start)
    expect(cues[1]!.end).toBe(9_000)
  })
})
