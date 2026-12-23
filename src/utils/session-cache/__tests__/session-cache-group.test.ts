import type { ProxyResponse } from "@/types/proxy-fetch"
import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { SessionCache } from "../session-cache-group"

function response(body: string): ProxyResponse {
  return { status: 200, statusText: "OK", headers: [], body, bodyEncoding: "text" }
}

describe("SessionCache", () => {
  beforeEach(() => {
    fakeBrowser.reset()
  })

  // The blog asks with the reader's audience in the query, and someone who upgrades must not be
  // answered from the day-long entry for their old plan.
  it("keys an answer by the full URL, query included", async () => {
    const cache = new SessionCache("blog-fetch")
    const free = "https://readfrog.app/api/blog/latest?locale=en&audience=free"
    const pro = "https://readfrog.app/api/blog/latest?locale=en&audience=pro"

    await cache.set("GET", free, response("for free"))

    expect(await cache.get("GET", free)).toEqual(response("for free"))
    expect(await cache.get("GET", pro)).toBeUndefined()
  })
})
