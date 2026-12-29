import { describe, expect, it } from "vitest"
import { dropSurplusClosers, toToolArguments } from "../tool-input"

describe("dropSurplusClosers", () => {
  it("drops the closing brackets written after the input has ended", () => {
    expect(dropSurplusClosers('{"name":"Dictionary","options":{"columns":[{"id":"a"}]}}}')).toBe(
      '{"name":"Dictionary","options":{"columns":[{"id":"a"}]}}',
    )
    expect(dropSurplusClosers('{"ids":["a","b"]}]} \n')).toBe('{"ids":["a","b"]}')
  })

  it("keeps a closing bracket that is part of a value", () => {
    expect(dropSurplusClosers('{"text":"a}"}}')).toBe('{"text":"a}"}')
  })

  it("has nothing to give for an input that is wrong in another way", () => {
    // Cut off in the middle of a value.
    expect(dropSurplusClosers('{"text":"see {a}')).toBeNull()
    expect(dropSurplusClosers('{"ids":["a"')).toBeNull()
    expect(dropSurplusClosers("")).toBeNull()
    // Already JSON: whatever failed, it was not this.
    expect(dropSurplusClosers('{"part":2}')).toBeNull()
  })
})

describe("toToolArguments", () => {
  it("gives a tool the object the model wrote", () => {
    const input = { part: 2, find: null }
    expect(toToolArguments(input)).toBe(input)
  })

  it.each([[null], [undefined], [[]], [[{ part: 2 }]], ["frog"], [2], [true]])(
    "reads %j as a call with no arguments",
    (input) => {
      expect(toToolArguments(input)).toEqual({})
    },
  )
})
