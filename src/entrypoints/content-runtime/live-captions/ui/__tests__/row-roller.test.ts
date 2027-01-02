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
  const [first] = host.children
  roller.sync([word(0, "of "), word(1, "the "), word(2, "str")])
  roller.sync([word(0, "of "), word(1, "the "), word(3, "Strongback")])
  expect(host.textContent).toBe("of the Strongback")
  expect(host.firstElementChild).toBe(first)

  // The queue holds fewer words than the row does.
  roller.sync([word(3, "Strongback"), word(4, " will")])
  expect(host.textContent).toBe("of the Strongback will")

  roller.sync([])
  expect(host.childElementCount).toBe(0)
})
