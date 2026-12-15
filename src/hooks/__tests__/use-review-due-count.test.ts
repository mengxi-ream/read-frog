import { describe, expect, it } from "vitest"
import { getQueriesStatus } from "../use-review-due-count"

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
