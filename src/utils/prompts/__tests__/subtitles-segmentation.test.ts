import { expect, it } from "vitest"
import { getSubtitlesSegmentationPrompt } from "../subtitles-segmentation"

it("sends the captions in tags, and counts them as content", () => {
  const captions = "so we asked $& and they said no"

  const { systemPrompt, prompt, diagnostics } = getSubtitlesSegmentationPrompt(captions)

  expect(prompt).toBe(`<captions>\n${captions}\n</captions>`)
  // The same for every stretch, or a provider could not keep it in its cache.
  expect(systemPrompt).not.toContain(captions)
  expect(diagnostics).toEqual({ contextChars: 0, contentChars: captions.length })
})
