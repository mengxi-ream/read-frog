import type { SubtitlesFragment } from "../types"
import type { VideoSummaryProviderRef } from "../video-summary"
import { hashKey } from "@tanstack/react-query"
import { describe, expect, it } from "vitest"
import {
  buildTranscript,
  sampleTranscript,
  stripLeadingHeading,
  videoSummaryQueryKey,
} from "../video-summary"

function fragment(text: string): SubtitlesFragment {
  return { text, start: 0, end: 1000 }
}

describe("buildTranscript", () => {
  it("keeps one line per cue and drops blank ones", () => {
    expect(buildTranscript([fragment("first"), fragment("   "), fragment("second")])).toBe(
      "first\nsecond",
    )
  })

  it("strips zero-width characters", () => {
    expect(buildTranscript([fragment("a​b﻿")])).toBe("ab")
  })

  it("does not truncate long transcripts", () => {
    const long = Array.from({ length: 400 }, () => fragment("x".repeat(50)))

    expect(buildTranscript(long)).toHaveLength(400 * 50 + 399)
  })
})

describe("stripLeadingHeading", () => {
  it("removes a title the model added despite being told not to", () => {
    expect(stripLeadingHeading("## A Title\n\nThe body.")).toBe("The body.")
  })

  it("keeps headings the summary itself uses further down", () => {
    const summary = "Opening.\n\n## A section\nMore."

    expect(stripLeadingHeading(summary)).toBe(summary)
  })

  it("leaves an answer that opens with prose alone", () => {
    expect(stripLeadingHeading("Just prose.")).toBe("Just prose.")
  })
})

function localRef(model: string) {
  return {
    kind: "local",
    id: "deepseek",
    name: "DeepSeek",
    config: {
      id: "deepseek",
      name: "DeepSeek",
      enabled: true,
      provider: "deepseek",
      apiKey: "test-key",
      model: { model, isCustomModel: false, customModel: null },
    },
  } as unknown as VideoSummaryProviderRef
}

function systemRef(providerId: string, model = providerId) {
  return {
    kind: "system",
    id: providerId,
    name: providerId,
    model,
  } as unknown as VideoSummaryProviderRef
}

const NO_BUILT_IN_AI_CHOICES = { models: {} }

describe("videoSummaryQueryKey", () => {
  it("separates the cache per video, language and provider", () => {
    const ref = systemRef("built-in-ai")
    const base = videoSummaryQueryKey("video-1", "cmn", ref, NO_BUILT_IN_AI_CHOICES)

    expect(hashKey(base)).not.toBe(
      hashKey(videoSummaryQueryKey("video-2", "cmn", ref, NO_BUILT_IN_AI_CHOICES)),
    )
    expect(hashKey(base)).not.toBe(
      hashKey(videoSummaryQueryKey("video-1", "eng", ref, NO_BUILT_IN_AI_CHOICES)),
    )
    expect(hashKey(base)).not.toBe(
      hashKey(videoSummaryQueryKey("video-1", "cmn", systemRef("other"), NO_BUILT_IN_AI_CHOICES)),
    )
    expect(hashKey(base)).toBe(
      hashKey(videoSummaryQueryKey("video-1", "cmn", ref, NO_BUILT_IN_AI_CHOICES)),
    )
  })

  it("separates a local provider edited under the same id", () => {
    const before = videoSummaryQueryKey("video-1", "cmn", localRef("v1"), NO_BUILT_IN_AI_CHOICES)
    const after = videoSummaryQueryKey("video-1", "cmn", localRef("v2"), NO_BUILT_IN_AI_CHOICES)

    expect(hashKey(before)).not.toBe(hashKey(after))
  })

  it("separates a Built-in AI model's summary per reasoning level picked for subtitles on it", () => {
    const ref = systemRef("read-frog-ai:gpt-6-luna", "gpt-6-luna")
    const keyWith = (models: Record<string, { reasoning?: Record<string, string> }>) =>
      hashKey(videoSummaryQueryKey("video-1", "cmn", ref, { models }))

    const unset = keyWith({})
    const low = keyWith({ "gpt-6-luna": { reasoning: { videoSubtitles: "low" } } })
    const high = keyWith({ "gpt-6-luna": { reasoning: { videoSubtitles: "high" } } })

    expect(new Set([unset, low, high]).size).toBe(3)
    // Another model's level, or another use's on this model, leaves the summary alone.
    expect(keyWith({ "gpt-6.2-sol": { reasoning: { videoSubtitles: "high" } } })).toBe(unset)
    expect(keyWith({ "gpt-6-luna": { reasoning: { chat: "high" } } })).toBe(unset)
  })

  it("hashes the same regardless of the order fields were written in", () => {
    const a = videoSummaryQueryKey(
      "video-1",
      "cmn",
      {
        kind: "system",
        id: "built-in-ai",
        name: "built-in-ai",
        modelTier: "standard",
      } as unknown as VideoSummaryProviderRef,
      NO_BUILT_IN_AI_CHOICES,
    )
    const b = videoSummaryQueryKey(
      "video-1",
      "cmn",
      {
        modelTier: "standard",
        name: "built-in-ai",
        id: "built-in-ai",
        kind: "system",
      } as unknown as VideoSummaryProviderRef,
      NO_BUILT_IN_AI_CHOICES,
    )

    expect(hashKey(a)).toBe(hashKey(b))
  })
})

describe("sampleTranscript", () => {
  const lines = (count: number) => Array.from({ length: count }, (_, i) => `line ${i}`)

  it("leaves a transcript that already fits untouched", () => {
    const transcript = "one\ntwo\nthree"

    expect(sampleTranscript(transcript, 100)).toBe(transcript)
  })

  it("stays inside the budget once the transcript exceeds it", () => {
    const transcript = lines(400).join("\n")

    expect(sampleTranscript(transcript, 500).length).toBeLessThanOrEqual(500)
  })

  it("reaches the end of the video rather than only its opening", () => {
    const transcript = lines(400).join("\n")
    const sampled = sampleTranscript(transcript, 500)

    expect(sampled).toContain("line 0")
    expect(sampled).toContain("line 200")
    expect(sampled).toContain("line 350")
  })

  it("keeps every sampled cue whole", () => {
    const transcript = lines(400).join("\n")
    const source = new Set(lines(400))

    for (const cue of sampleTranscript(transcript, 500).split("\n").filter(Boolean)) {
      expect(source.has(cue)).toBe(true)
    }
  })
})
