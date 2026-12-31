import type { MangaTabChange, MangaTabMemory } from "../protocol"
import { describe, expect, it } from "vitest"
import { changeMangaTabMemory, EMPTY_MANGA_TAB_MEMORY, isOffInMangaTab } from "../tab-memory"

/** What a tab remembers after `changes` on the pages of these hosts, one after the other. */
function after(...changes: [host: string, change: MangaTabChange][]): MangaTabMemory {
  return changes.reduce(
    (memory, [host, change]) => changeMangaTabMemory(memory, host, change),
    EMPTY_MANGA_TAB_MEMORY,
  )
}

describe("what a tab remembers of manga translation", () => {
  it("is each site it was turned off on, whatever came on others, until it is on there again", () => {
    const memory = after(
      ["a.example", "off"],
      ["b.example", "on"],
      ["b.example", "off"],
      ["c.example", "on"],
      ["c.example", "ranOut"],
      ["d.example", "on"],
      ["d.example", "ended"],
    )
    const off = (from: MangaTabMemory) =>
      ["a.example", "b.example", "c.example", "d.example"].filter((host) =>
        isOffInMangaTab(from, host),
      )
    expect(off(memory)).toEqual(["a.example", "b.example"])
    expect(off(changeMangaTabMemory(memory, "a.example", "on"))).toEqual(["b.example"])
  })

  it("counts all the hosts of a site as one, for what was turned off", () => {
    const memory = after(["www.a.example", "off"], ["m.b.co.jp", "off"])
    for (const host of ["a.example", "m.a.example", "b.co.jp"]) {
      expect(isOffInMangaTab(memory, host)).toBe(true)
    }
    expect(isOffInMangaTab(memory, "c.co.jp")).toBe(false)
    expect(isOffInMangaTab(changeMangaTabMemory(memory, "a.example", "on"), "www.a.example")).toBe(
      false,
    )
  })

  it("is that the credit is spent, until it is on again or another account may come", () => {
    const memory = after(["a.example", "on"], ["a.example", "ranOut"], ["a.example", "off"])
    expect(memory).toMatchObject({ on: null, ranOut: true })
    for (const change of ["on", "ended"] as const) {
      expect(changeMangaTabMemory(memory, "b.example", change).ranOut).toBe(false)
    }
  })
})
