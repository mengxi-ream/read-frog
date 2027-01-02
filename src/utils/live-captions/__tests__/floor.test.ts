import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createFloor } from "../floor"

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

interface Said {
  kind: "partial" | "final"
  text: string
  source?: "microphone"
}

function setup() {
  const said: string[] = []
  const floor = createFloor<Said>(({ text }) => said.push(text))
  return {
    said,
    floor,
    tab: (text: string, kind: Said["kind"] = "partial") => floor.hear({ kind, text }),
    reader: (text: string, kind: Said["kind"] = "partial") =>
      floor.hear({ kind, text, source: "microphone" }),
  }
}

describe("createFloor", () => {
  it("lets one end a sentence before the other is shown, with only the newest of each", () => {
    const { said, tab, reader } = setup()
    tab("so")
    reader("I")
    reader("I see")
    reader("I see.", "final")
    reader("And")
    tab("so we")
    expect(said).toEqual(["so", "so we"])
    tab("so we go.", "final")
    expect(said).toEqual(["so", "so we", "so we go.", "I see.", "And"])
  })

  it("does not wait for the end of a sentence that pauses", () => {
    const { said, tab, reader } = setup()
    tab("so")
    reader("I")
    vi.advanceTimersByTime(699)
    expect(said).toEqual(["so"])
    vi.advanceTimersByTime(1)
    expect(said).toEqual(["so", "I"])
  })

  it("has nobody wait longer than four seconds", () => {
    const { said, tab, reader } = setup()
    tab("so")
    reader("I")
    for (let waited = 0; waited < 4_000; waited += 200) {
      expect(said).not.toContain("I")
      tab(`so ${waited}`)
      vi.advanceTimersByTime(200)
    }
    expect(said).toContain("I")
  })

  it("forgets who waits", () => {
    const { said, floor, tab, reader } = setup()
    tab("so")
    reader("I")
    floor.clear()
    vi.advanceTimersByTime(5_000)
    expect(said).toEqual(["so"])
  })
})
