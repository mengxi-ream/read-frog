import { describe, expect, it } from "vitest"
import { fieldArg, fieldArgs, LAYOUT_LIST_MAX_ITEMS, listArg, shownValue, textArg } from "../args"

// What a layout may give: the engine passes it all on.
const OTHER = [null, undefined, true, ["a"], { word: "x" }, Number.NaN, Number.POSITIVE_INFINITY]

describe("textArg", () => {
  it("takes text as it is, and writes a number out", () => {
    expect(["n1", " n1 ", 7, 3.5, 0].map(textArg)).toEqual(["n1", " n1 ", "7", "3.5", "0"])
  })

  it("takes blank text, and anything that is no text or number, for none", () => {
    expect(["", "  \n", ...OTHER].map(textArg)).toEqual(Array.from({ length: 9 }, () => undefined))
  })
})

describe("listArg", () => {
  it("keeps a list's texts and numbers, in their order", () => {
    expect(listArg(["cite", "", "  ", 3, null, { word: "x" }, Number.NaN, true, "trust"])).toEqual([
      "cite",
      3,
      "trust",
    ])
  })

  it("takes one text or number for a list of it", () => {
    expect(listArg("cite")).toEqual(["cite"])
    expect(listArg(3)).toEqual([3])
  })

  it("is empty when nothing in it can be asked about", () => {
    expect([[], [null, " "], undefined, null, { a: 1 }, true].map(listArg)).toEqual(
      Array.from({ length: 6 }, () => []),
    )
  })

  it("keeps the first items of a list over its limit", () => {
    const many = Array.from({ length: LAYOUT_LIST_MAX_ITEMS + 9 }, (_, index) => index)
    expect(listArg(many)).toEqual(many.slice(0, LAYOUT_LIST_MAX_ITEMS))
  })
})

describe("fieldArgs", () => {
  it("keeps the fields a note may hold: text, a number, true or false", () => {
    expect(
      fieldArgs({ notebase: "n", c1: "cite", count: 2, zero: 0, known: false }, ["notebase"]),
    ).toEqual({ c1: "cite", count: 2, zero: 0, known: false })
  })

  it("leaves out what a note cannot hold, and the function's own arguments", () => {
    expect(
      fieldArgs(
        {
          deck: "d",
          type: "t",
          blank: " ",
          list: ["a"],
          object: { a: 1 },
          nothing: null,
          nan: Number.NaN,
          Front: "cite",
        },
        ["deck", "type"],
      ),
    ).toEqual({ Front: "cite" })
    expect(fieldArgs({ notebase: "n", c1: ["a"], c2: {} }, ["notebase"])).toEqual({})
  })

  it("takes one field as it takes them all", () => {
    expect(["cite", 2, true].map(fieldArg)).toEqual(["cite", 2, true])
    expect(["", [1], {}, null].map(fieldArg)).toEqual([undefined, undefined, undefined, undefined])
  })
})

describe("shownValue", () => {
  it("shows a cell's text or number, and nothing of any other cell", () => {
    expect(["to quote", 3, 0].map(shownValue)).toEqual(["to quote", 3, 0])
    // A picture's cell, a checkbox's, an empty one.
    expect(
      [{ src: "rf://media/1", clozes: [] }, true, false, "  ", null, undefined, ["a"]].map(
        shownValue,
      ),
    ).toEqual(Array.from({ length: 7 }, () => undefined))
  })
})
