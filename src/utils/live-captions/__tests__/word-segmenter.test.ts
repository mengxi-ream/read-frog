import type { RecognizerEvent } from "../segmenter"
import { describe, expect, it } from "vitest"
import { createTwoLayerSegmenter } from "../word-segmenter"

const partial = (text: string): RecognizerEvent => ({ kind: "partial", text })
const final = (text: string): RecognizerEvent => ({ kind: "final", text })
const texts = (segments: { text: string }[]) => segments.map((s) => s.text)

describe("createTwoLayerSegmenter", () => {
  it("commits a sentence only once it has held across stableAfter partials", () => {
    const seg = createTwoLayerSegmenter({ stableAfter: 2, maxCommitChars: 160 })
    // First sighting of a word is never stable, so nothing commits yet.
    expect(texts(seg.push(partial("hello there.")).committed)).toEqual([])
    const next = seg.push(partial("hello there. and then"))
    expect(texts(next.committed)).toEqual(["hello there."])
    expect(texts(next.newlyCommitted)).toEqual(["hello there."])
    // "and then" has not yet repeated, so it is forming but not translatable.
    expect(next.translatable).toBe("")
    expect(next.forming).toBe("and then")
  })

  it("never commits a word the recognizer rewrites before it settles", () => {
    const seg = createTwoLayerSegmenter({ stableAfter: 2, maxCommitChars: 160 })
    seg.push(partial("i mean BC"))
    seg.push(partial("i mean BC is")) // "BC" looks stable here but has no sentence end
    seg.push(partial("i mean BBC is good.")) // recognizer corrects BC -> BBC
    const settled = seg.push(partial("i mean BBC is good. and"))
    // The committed sentence carries the corrected word, never the stale "BC".
    expect(texts(settled.committed)).toEqual(["i mean BBC is good."])
  })

  it("keeps unstable trailing words out of translatable but shows them in forming", () => {
    const seg = createTwoLayerSegmenter({ stableAfter: 2, maxCommitChars: 160 })
    seg.push(partial("alpha beta"))
    const snap = seg.push(partial("alpha beta gamma"))
    expect(snap.translatable).toBe("alpha beta") // stable, safe to translate
    expect(snap.forming).toBe("alpha beta gamma") // newest word shown, not yet translated
  })

  it("force-cuts an over-long stable tail at a word boundary, within the stable span", () => {
    const seg = createTwoLayerSegmenter({ stableAfter: 2, maxCommitChars: 20 })
    const words = "one two three four five six seven eight nine".split(" ")
    seg.push(partial(words.join(" ")))
    const snap = seg.push(partial(words.join(" "))) // all words now stable
    for (const segment of snap.committed) {
      expect(segment.text.length).toBeLessThanOrEqual(20)
      expect(segment.text.startsWith(" ")).toBe(false)
    }
    // Reassembling committed words plus the forming tail loses nothing.
    expect([...texts(snap.committed), snap.forming].join(" ").trim()).toBe(words.join(" "))
  })

  it("bounds the forming tail across a run-on with no punctuation", () => {
    const seg = createTwoLayerSegmenter({ stableAfter: 2, maxCommitChars: 40 })
    const words = Array.from({ length: 60 }, (_, i) => `word${i}`)
    let translatableMax = 0
    for (let count = 1; count <= words.length; count++) {
      const text = words.slice(0, count).join(" ")
      seg.push(partial(text))
      const snap = seg.push(partial(text)) // repeat so the prefix is stable
      translatableMax = Math.max(translatableMax, snap.translatable.length)
    }
    expect(translatableMax).toBeLessThanOrEqual(40)
  })

  it("commits the forming tail on a final and starts the next utterance fresh", () => {
    const seg = createTwoLayerSegmenter({ stableAfter: 2, maxCommitChars: 160 })
    seg.push(partial("no pause yet"))
    const finished = seg.push(final("No pause yet at all"))
    expect(texts(finished.committed)).toEqual(["No pause yet at all"])
    expect(finished.forming).toBe("")
    expect(finished.translatable).toBe("")
    seg.push(partial("a new one begins."))
    const next = seg.push(partial("a new one begins. and")) // the sentence has now held twice
    expect(texts(next.committed)).toEqual(["No pause yet at all", "a new one begins."])
  })

  it("gives every committed segment a unique, growing id", () => {
    const seg = createTwoLayerSegmenter({ stableAfter: 2, maxCommitChars: 160 })
    seg.push(partial("first. second."))
    const snap = seg.push(final("First. Second. Third."))
    expect(snap.committed.map((s) => s.id)).toEqual([0, 1, 2])
  })

  it("holds committed text when a later hypothesis shrinks", () => {
    const seg = createTwoLayerSegmenter({ stableAfter: 2, maxCommitChars: 160 })
    seg.push(partial("keep this. plus"))
    seg.push(partial("keep this. plus more")) // "keep this." commits
    const shrunk = seg.push(partial("keep this."))
    expect(texts(shrunk.committed)).toEqual(["keep this."])
    expect(shrunk.forming).toBe("")
  })

  it("respects a higher stableAfter before trusting a word", () => {
    const seg = createTwoLayerSegmenter({ stableAfter: 3, maxCommitChars: 160 })
    seg.push(partial("done."))
    expect(texts(seg.push(partial("done. next")).committed)).toEqual([]) // only 2 agreements
    const third = seg.push(partial("done. next word"))
    expect(texts(third.committed)).toEqual(["done."]) // 3rd agreement locks it
  })
})
