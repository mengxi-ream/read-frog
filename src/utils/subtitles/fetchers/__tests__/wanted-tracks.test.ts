import type { LanguageTag } from "@read-frog/definitions"
import { describe, expect, it } from "vitest"
import { WantedTracks } from "../wanted-tracks"

const getLabel = (label: string) => label

/** What a reader of a language gets from a video with tracks under these names. */
async function pick(tag: LanguageTag, labels: string[], picked?: string) {
  const tracks = new WantedTracks(async () => ({ tag, isLanguageOf: async () => false }))
  await tracks.update()
  return tracks.pick(labels, { getLabel, isPicked: (label) => label === picked })
}

describe("WantedTracks", () => {
  it.each<[LanguageTag, string[], string | null]>([
    ["zh-Hant", ["en", "zh-Hans", "zh-TW"], "zh-TW"],
    ["zh-Hant", ["en", "zh-CN"], null],
    ["zh-Hans", ["zh-TW", "zh-CN"], "zh-CN"],
    ["en", ["zh", "en-GB"], "en-GB"],
    // A talk in both: `pt` is the one of Portugal there.
    ["pt-BR", ["pt", "pt-BR"], "pt-BR"],
    ["pt-PT", ["pt", "pt-BR"], "pt"],
    ["pt-BR", ["pt-PT"], null],
    // The words have to say which Chinese it is, so a track that is named comes first.
    ["zh-Hant", ["zh", "zh-HK"], "zh-HK"],
    ["zh-Hant", ["en", "zh"], "zh"],
    ["es", ["zh"], null],
    ["es", ["", "und"], null],
  ])("gives a reader of %s, of %j, %j", async (tag, labels, expected) => {
    expect(await pick(tag, labels)).toBe(expected)
  })

  it("takes the one picked in the player when two are in the language", async () => {
    expect(await pick("zh-Hant", ["zh-TW", "zh-HK"])).toBe("zh-TW")
    expect(await pick("zh-Hant", ["zh-TW", "zh-HK"], "zh-HK")).toBe("zh-HK")
    expect(await pick("zh-Hant", ["zh-TW", "en"], "en")).toBe("zh-TW")
  })

  it("picks a track again only while its words are in the language", async () => {
    let words = "traditional"
    const tracks = new WantedTracks(async () => ({
      tag: "zh-Hant",
      isLanguageOf: async ([caption]) => caption === "traditional",
    }))
    await tracks.update()

    expect(tracks.pick(["zh", "en"], { getLabel })).toBe("zh")
    await expect(tracks.isFit("zh", () => [words])).resolves.toBe(true)
    expect(tracks.pick(["zh", "en"], { getLabel })).toBe("zh")

    words = "simplified"
    await expect(tracks.isFit("zh", () => [words])).resolves.toBe(false)
    expect(tracks.pick(["zh", "en"], { getLabel })).toBeNull()
    // The fetcher's own choice can still be that track.
    await expect(tracks.isFit("zh", () => [words])).resolves.toBe(true)
  })

  it("picks none while the reader wants none", async () => {
    let tag: LanguageTag | null = "en"
    const tracks = new WantedTracks(async () => tag && { tag, isLanguageOf: async () => true })
    expect(tracks.pick(["en"], { getLabel })).toBeNull()

    await tracks.update()
    expect(tracks.pick(["en"], { getLabel })).toBe("en")

    tag = null
    await tracks.update()
    expect(tracks.pick(["en"], { getLabel })).toBeNull()
  })
})
