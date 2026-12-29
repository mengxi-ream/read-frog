import type { RecognizerEvent } from "../segmenter"
import { describe, expect, it } from "vitest"
import { createSegmenter } from "../segmenter"

const partial = (text: string): RecognizerEvent => ({ kind: "partial", text })
const final = (text: string): RecognizerEvent => ({ kind: "final", text })
const texts = (segments: { text: string }[]) => segments.map((s) => s.text)

describe("createSegmenter", () => {
  it("commits a sentence at terminal punctuation and keeps the rest forming", () => {
    const segmenter = createSegmenter({ maxSegmentChars: 80 })
    const snapshot = segmenter.push(partial("Hello there. And then"))
    expect(texts(snapshot.committed)).toEqual(["Hello there."])
    expect(texts(snapshot.newlyCommitted)).toEqual(["Hello there."])
    expect(snapshot.pending).toBe("And then")
  })

  it("does not re-commit a sentence as the partial keeps growing", () => {
    const segmenter = createSegmenter({ maxSegmentChars: 80 })
    segmenter.push(partial("Hello there. And then"))
    const next = segmenter.push(partial("Hello there. And then we left."))
    expect(texts(next.committed)).toEqual(["Hello there.", "And then we left."])
    expect(texts(next.newlyCommitted)).toEqual(["And then we left."])
    expect(next.pending).toBe("")
  })

  it("forces a cut at a word boundary when a tail runs on without punctuation", () => {
    const segmenter = createSegmenter({ maxSegmentChars: 20 })
    const snapshot = segmenter.push(partial("one two three four five six seven"))
    expect(snapshot.committed.length).toBeGreaterThan(0)
    for (const segment of snapshot.committed) {
      expect(segment.text.length).toBeLessThanOrEqual(20)
      expect(segment.text.startsWith(" ")).toBe(false)
    }
    // Nothing is lost: committed words plus the pending tail are the whole input.
    expect([...texts(snapshot.committed), snapshot.pending].join(" ").trim()).toBe(
      "one two three four five six seven",
    )
  })

  it("commits the forming tail on a final and resets for the next utterance", () => {
    const segmenter = createSegmenter({ maxSegmentChars: 80 })
    segmenter.push(partial("No pause yet"))
    const finished = segmenter.push(final("No pause yet at all"))
    expect(texts(finished.committed)).toEqual(["No pause yet at all"])
    expect(finished.pending).toBe("")
    // The next utterance starts its own segment, not an extension of the last.
    const next = segmenter.push(partial("A new one."))
    expect(texts(next.newlyCommitted)).toEqual(["A new one."])
    expect(texts(next.committed)).toEqual(["No pause yet at all", "A new one."])
  })

  it("gives every committed segment a unique, stable id", () => {
    const segmenter = createSegmenter({ maxSegmentChars: 80 })
    segmenter.push(partial("First. Second."))
    const snapshot = segmenter.push(final("First. Second. Third."))
    expect(snapshot.committed.map((s) => s.id)).toEqual([0, 1, 2])
  })

  it("holds committed text when a later hypothesis shrinks", () => {
    const segmenter = createSegmenter({ maxSegmentChars: 80 })
    segmenter.push(partial("Keep this. Plus more"))
    const shrunk = segmenter.push(partial("Keep this."))
    expect(texts(shrunk.committed)).toEqual(["Keep this."])
    expect(shrunk.pending).toBe("")
  })

  it("splits CJK sentences on full-width punctuation", () => {
    const segmenter = createSegmenter({ maxSegmentChars: 80 })
    const snapshot = segmenter.push(partial("你好。我们开始"))
    expect(texts(snapshot.committed)).toEqual(["你好。"])
    expect(snapshot.pending).toBe("我们开始")
  })

  it("keeps the forming tail bounded across a run-on utterance", () => {
    const segmenter = createSegmenter({ maxSegmentChars: 40 })
    const words = Array.from({ length: 60 }, (_, i) => `word${i}`)
    let pendingMax = 0
    for (let count = 1; count <= words.length; count++) {
      const snapshot = segmenter.push(partial(words.slice(0, count).join(" ")))
      pendingMax = Math.max(pendingMax, snapshot.pending.length)
    }
    // The old behaviour let one line grow without limit; now the tail is capped.
    expect(pendingMax).toBeLessThanOrEqual(40)
  })
})
