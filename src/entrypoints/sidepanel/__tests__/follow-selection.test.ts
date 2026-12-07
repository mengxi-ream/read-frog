import { describe, expect, it } from "vitest"
import { shouldFollowSelection } from "../translate/follow-selection"

describe("shouldFollowSelection", () => {
  it("follows a selection from a tab in the panel's own window", () => {
    expect(
      shouldFollowSelection({
        shown: true,
        followSelection: true,
        panelWindowId: 3,
        senderWindowId: 3,
      }),
    ).toBe(true)
  })

  it("leaves a selection in another window to that window's panel", () => {
    expect(
      shouldFollowSelection({
        shown: true,
        followSelection: true,
        panelWindowId: 3,
        senderWindowId: 4,
      }),
    ).toBe(false)
  })

  it("follows nothing while the switch is off", () => {
    expect(
      shouldFollowSelection({
        shown: true,
        followSelection: false,
        panelWindowId: 3,
        senderWindowId: 3,
      }),
    ).toBe(false)
  })

  it("follows nothing while another tool is showing", () => {
    expect(
      shouldFollowSelection({
        shown: false,
        followSelection: true,
        panelWindowId: 3,
        senderWindowId: 3,
      }),
    ).toBe(false)
  })

  it("follows nothing before the panel knows its window", () => {
    expect(
      shouldFollowSelection({
        shown: true,
        followSelection: true,
        panelWindowId: null,
        senderWindowId: 3,
      }),
    ).toBe(false)
  })
})
