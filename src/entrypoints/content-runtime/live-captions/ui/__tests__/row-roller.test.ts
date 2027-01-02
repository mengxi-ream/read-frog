// @vitest-environment jsdom
import { expect, it } from "vitest"
import { createRowRoller } from "../row-roller"

// Lines and their movement need a layout, which jsdom has not: they are checked in a browser.
it("adds words without touching those that are there, and takes back what was corrected", () => {
  const host = document.createElement("div")
  const row = document.createElement("div")
  row.append(host)
  const roller = createRowRoller(host, row, () => false)
  const word = (id: number, text: string) => ({ id, text })

  roller.sync([word(0, "of "), word(1, "the ")])
  const first = host.querySelector(".rf-lc-rolled")
  roller.sync([word(0, "of "), word(1, "the "), word(2, "str")])
  roller.sync([word(0, "of "), word(1, "the "), word(3, "Strongback")])
  expect(host.textContent).toBe("of the Strongback")
  expect(host.querySelector(".rf-lc-rolled")).toBe(first)

  // The queue holds fewer words than the row does.
  roller.sync([word(3, "Strongback"), word(4, " will")])
  expect(host.textContent).toBe("of the Strongback will")

  roller.sync([])
  expect(host.childElementCount).toBe(0)
})

it("gives each speaker a line with their number, and takes it away with its words", () => {
  const host = document.createElement("div")
  const row = document.createElement("div")
  row.append(host)
  const roller = createRowRoller(host, row, () => false)
  const word = (id: number, text: string, speaker: string) => ({ id, text, speaker })
  const turns = () =>
    [...host.children].map((turn) => [...turn.children].map((part) => part.textContent))

  roller.sync([word(0, "Thank ", "1"), word(1, "you.", "1"), word(2, " Um,", "1")])
  expect(turns()).toEqual([["1", "Thank you. Um,"]])
  roller.sync([word(0, "Thank ", "1"), word(1, "you.", "1"), word(3, " Um,", "2")])
  expect(turns()).toEqual([
    ["1", "Thank you."],
    ["2", " Um,"],
  ])
  roller.sync([word(0, "Thank ", "1"), word(1, "you.", "1")])
  expect(turns()).toEqual([["1", "Thank you."]])
})
