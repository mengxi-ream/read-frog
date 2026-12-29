import { beforeEach, describe, expect, it } from "vitest"
import {
  clearExpectedConfigWrites,
  expectConfigWrite,
  takeExpectedConfigWrite,
} from "../own-writes"

// The writes of the config that are not the user's (a migration, a landing, a
// reset, what Google Drive brought) are announced, and the change tracker
// notes nothing of each, once.

beforeEach(() => {
  clearExpectedConfigWrites()
})

describe("expected config writes", () => {
  it("are skipped once, as storage gives them back", () => {
    expectConfigWrite({ a: 1, gone: undefined, nested: { b: [1, 2] } })

    // Storage keeps JSON: the undefined field is not there.
    expect(takeExpectedConfigWrite({ a: 1, nested: { b: [1, 2] } })).toBe("extension")
    expect(takeExpectedConfigWrite({ a: 1, nested: { b: [1, 2] } })).toBeNull()
  })

  it("do not match another value", () => {
    expectConfigWrite({ a: 1 })

    expect(takeExpectedConfigWrite({ a: 2 })).toBeNull()
    expect(takeExpectedConfigWrite({ a: 1 })).toBe("extension")
  })

  it("say who wrote them", () => {
    expectConfigWrite({ a: 1 }, "drive")
    expectConfigWrite({ a: 2 })

    expect(takeExpectedConfigWrite({ a: 2 })).toBe("extension")
    expect(takeExpectedConfigWrite({ a: 1 })).toBe("drive")
  })

  it("keep only the last few, so a write that never came does not stay forever", () => {
    for (let index = 0; index < 9; index++) expectConfigWrite({ index })

    expect(takeExpectedConfigWrite({ index: 0 })).toBeNull()
    expect(takeExpectedConfigWrite({ index: 8 })).toBe("extension")
    expect(takeExpectedConfigWrite({ index: 1 })).toBe("extension")
  })
})
