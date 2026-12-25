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

    await cache.set("GET", free, response("for free"), cache.clearCount)

    expect(await cache.get("GET", free)).toEqual(response("for free"))
    expect(await cache.get("GET", pro)).toBeUndefined()
  })

  it("does not keep an answer to a request from before a clear", async () => {
    const cache = new SessionCache("auth")
    const url = "https://api.readfrog.app/api/identity/get-session"

    const { clearCount } = cache
    // Each caller has an instance of its own.
    await new SessionCache("auth").clear()
    await cache.set("GET", url, response("null"), clearCount)
    expect(await cache.get("GET", url)).toBeUndefined()

    await cache.set("GET", url, response("signed in"), cache.clearCount)
    expect(await cache.get("GET", url)).toEqual(response("signed in"))
  })

  it("keeps nothing when the clear runs while the answer is being written", async () => {
    const url = "https://api.readfrog.app/api/identity/get-session"
    // One microtask later each time, so the clear lands between every pair of writes.
    for (let delay = 0; delay < 60; delay++) {
      const cache = new SessionCache(`auth-${delay}`)
      const writing = cache.set("GET", url, response("null"), cache.clearCount)
      for (let tick = 0; tick < delay; tick++) await Promise.resolve()
      await Promise.all([writing, new SessionCache(`auth-${delay}`).clear()])
      expect(await cache.get("GET", url), `clear after ${delay} microtasks`).toBeUndefined()
    }
  })
})
