import { describe, expect, it } from "vitest"
import { getQueriesStatus, getReviewTimezone } from "../use-review-due-count"

describe("getQueriesStatus", () => {
  it("is ready once every query has data, and loading before", () => {
    expect(
      getQueriesStatus([
        { data: [], isError: false },
        { data: {}, isError: false },
      ]),
    ).toBe("ready")
    expect(
      getQueriesStatus([
        { data: [], isError: false },
        { data: undefined, isError: false },
      ]),
    ).toBe("loading")
  })

  it("is an error when a query fails with nothing to show", () => {
    expect(
      getQueriesStatus([
        { data: [], isError: false },
        { data: undefined, isError: true },
      ]),
    ).toBe("error")
  })

  it("stays ready when a refetch fails, so the numbers on screen stay", () => {
    expect(
      getQueriesStatus([
        { data: [], isError: true },
        { data: {}, isError: false },
      ]),
    ).toBe("ready")
  })
})

describe("getReviewTimezone", () => {
  const browserZone = new Intl.DateTimeFormat().resolvedOptions().timeZone

  it("counts the days in the account's time zone, as the website does", () => {
    expect(getReviewTimezone({ id: "u1", timezone: "Asia/Shanghai" })).toBe("Asia/Shanghai")
  })

  it("falls back to this browser's zone without a usable account zone", () => {
    for (const user of [
      undefined,
      { id: "u1" },
      { id: "u1", timezone: null },
      { id: "u1", timezone: "" },
      { id: "u1", timezone: "Mars/Olympus_Mons" },
    ]) {
      expect(getReviewTimezone(user)).toBe(browserZone)
    }
  })
})
