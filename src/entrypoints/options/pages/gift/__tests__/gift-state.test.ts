import type { GiftInvite, GiftStatus } from "@read-frog/api-contract"
import { describe, expect, it } from "vitest"
import {
  buildGiftAlbumCells,
  formatGiftYearLabel,
  getGiftSlotsLeft,
  getGiftSlotsShown,
  giftDialogHoldsWhatsNew,
} from "../gift-state"

const claimed = { friend: "z***@gmail.com", claimedAt: new Date("2026-11-01T00:00:00Z") }

const pending: GiftInvite = {
  state: "pending",
  id: "00000000-0000-4000-8000-000000000001",
  createdAt: new Date("2026-11-20T00:00:00Z"),
  code: "Ab3dEf7h",
  expiresAt: new Date("2026-11-27T00:00:00Z"),
}
const trialing: GiftInvite = {
  state: "trialing",
  id: "00000000-0000-4000-8000-000000000002",
  createdAt: new Date("2026-10-30T00:00:00Z"),
  ...claimed,
  trialEndsAt: new Date("2026-12-01T00:00:00Z"),
}
const paid: GiftInvite = {
  state: "paid",
  id: "00000000-0000-4000-8000-000000000003",
  createdAt: new Date("2026-10-20T00:00:00Z"),
  ...claimed,
  rewardedAt: new Date("2026-11-21T00:00:00Z"),
}

const eligible = (
  overrides: Partial<Extract<GiftStatus, { eligible: true }>> = {},
): GiftStatus => ({
  eligible: true,
  plan: "pro",
  slots: 2,
  invites: [],
  showDialog: false,
  showDot: false,
  opensAt: new Date("2026-10-14T00:00:00Z"),
  closesAt: new Date("2027-10-14T00:00:00Z"),
  nextSlotsAt: new Date("2027-10-14T00:00:00Z"),
  ...overrides,
})

describe("buildGiftAlbumCells", () => {
  it("floats the next stamp over the first slot while every slot is empty", () => {
    expect(buildGiftAlbumCells(5, []).map((cell) => cell.kind)).toEqual([
      "next",
      "empty",
      "empty",
      "empty",
      "empty",
    ])
  })

  it("puts the oldest link first, then the next slot and the empty ones", () => {
    // The server sends links newest first.
    const cells = buildGiftAlbumCells(5, [pending, trialing, paid])
    expect(cells.map((cell) => (cell.kind === "invite" ? cell.invite.state : cell.kind))).toEqual([
      "paid",
      "trialing",
      "pending",
      "next",
      "empty",
    ])
  })

  it("has no next slot once the slots are used up", () => {
    expect(buildGiftAlbumCells(2, [pending, paid]).map((cell) => cell.kind)).toEqual([
      "invite",
      "invite",
    ])
    expect(getGiftSlotsLeft({ slots: 2, invites: [pending, paid] })).toBe(0)
  })

  it("still shows and counts every link when there are more than the slots", () => {
    // An Ultra member who switched to Pro at renewal, before the new year's slots open.
    expect(buildGiftAlbumCells(2, [pending, trialing, paid])).toHaveLength(3)
    expect(getGiftSlotsLeft({ slots: 2, invites: [pending, trialing, paid] })).toBe(0)
    expect(getGiftSlotsShown({ slots: 2, invites: [pending, trialing, paid] })).toBe(3)
  })

  it("counts the plan's slots while some are still free", () => {
    expect(getGiftSlotsShown({ slots: 5, invites: [pending] })).toBe(5)
  })
})

describe("giftDialogHoldsWhatsNew", () => {
  it("waits while it is not yet known whether the gift dialog opens", () => {
    expect(
      giftDialogHoldsWhatsNew({ isPending: true, status: undefined, openedThisLoad: false }),
    ).toBe(true)
  })

  it("holds when the gift dialog is about to open", () => {
    expect(
      giftDialogHoldsWhatsNew({
        isPending: false,
        status: eligible({ showDialog: true }),
        openedThisLoad: false,
      }),
    ).toBe(true)
  })

  it("keeps holding for the rest of the load after the gift dialog opened", () => {
    expect(
      giftDialogHoldsWhatsNew({ isPending: false, status: eligible(), openedThisLoad: true }),
    ).toBe(true)
  })

  it("lets go for a guest, a member who cannot gift, or one who already saw the dialog", () => {
    for (const status of [undefined, { eligible: false } as const, eligible()]) {
      expect(giftDialogHoldsWhatsNew({ isPending: false, status, openedThisLoad: false })).toBe(
        false,
      )
    }
  })
})

describe("formatGiftYearLabel", () => {
  // Local noon, so the year is the same in every time zone the tests run in.
  const at = (date: string) => new Date(`${date}T12:00:00`)

  it("spans the two years a year of slots covers", () => {
    expect(formatGiftYearLabel({ opensAt: at("2026-10-14"), closesAt: at("2027-10-14") })).toBe(
      "2026–27",
    )
  })

  it("names one year when the slots close within the year they opened", () => {
    // Paid on Dec 20, slots open Jan 3, and the subscription is set to end on Dec 20.
    expect(formatGiftYearLabel({ opensAt: at("2027-01-03"), closesAt: at("2027-12-20") })).toBe(
      "2027",
    )
  })
})
