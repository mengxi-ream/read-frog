import type { MaimemoAccess } from "../maimemo/client"
import { describe, expect, it, vi } from "vitest"
import { listMaimemoNotepadTitles, MAIMEMO_API_BASE, saveMaimemoWords } from "../maimemo/client"
import { ConnectedAppRequestError } from "../types"

interface Call {
  method: string
  path: string
  body?: any
  init: RequestInit
}

type Route = (call: Call) => { status?: number; body: unknown }

// Not `new Response(…)`: the test setup's TextEncoder does not write UTF-8.
// As Maimemo answers a bigger notepad page (2026-12-18).
const MAIMEMO_MAX_NOTEPAD_PAGE = 10
const notepadPageTooBig = {
  status: 400,
  body: {
    errors: [
      {
        code: "common_invalid_param",
        msg: "Invalid parameters",
        info: "property 'limit' must be <= 10",
      },
    ],
    success: false,
  },
}

function fakeMaimemo(route: Route) {
  const calls: Call[] = []
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const path = (url as string).slice(MAIMEMO_API_BASE.length)
    const call = {
      method: init?.method ?? "GET",
      path,
      body: init?.body ? JSON.parse(init.body as string) : undefined,
      init: init!,
    }
    calls.push(call)
    const limit = Number(new URL(path, MAIMEMO_API_BASE).searchParams.get("limit") ?? 0)
    const { status = 200, body } =
      limit > MAIMEMO_MAX_NOTEPAD_PAGE ? notepadPageTooBig : route(call)
    return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
  })
  return { fetch, calls, summary: () => calls.map((call) => `${call.method} ${call.path}`) }
}

const ok = (data: unknown) => ({ body: { success: true, data, errors: [] } })

/** Tokens as the background hands them out: `tok`, renewed to `renewed`. */
function access(): MaimemoAccess & { renew: ReturnType<typeof vi.fn<MaimemoAccess["renew"]>> } {
  return {
    token: async () => "tok",
    renew: vi.fn<MaimemoAccess["renew"]>(async () => "renewed"),
  }
}

const unauthorized = {
  status: 401,
  body: {
    errors: [{ code: "common_unauthorized", msg: "Authorization failed", info: "" }],
    success: false,
  },
}

const bearer = (call: Call) => (call.init.headers as Record<string, string>).Authorization

function notepad(overrides: Record<string, unknown> = {}) {
  return {
    id: "np1",
    type: "NOTEPAD",
    status: "UNPUBLISHED",
    title: "陪读蛙",
    brief: "Words from Read Frog",
    tags: ["mine"],
    content: "# 2026-12-13\napple",
    // As Maimemo answers it (2026-12-18), not nested in `data` as its spec says.
    list: [
      { type: "CHAPTER", chapter: " 2026-12-13" },
      { type: "WORD", chapter: " 2026-12-13", word: "apple" },
    ],
    ...overrides,
  }
}

const payload = {
  notepadTitle: "陪读蛙",
  notepadBrief: "Words from Read Frog",
  words: ["Serendipity"],
}
const now = new Date(2026, 11, 14, 9, 30)

async function caught(promise: Promise<unknown>) {
  try {
    await promise
  } catch (error) {
    if (error instanceof ConnectedAppRequestError) return error.error
    throw error
  }
  throw new Error("expected a ConnectedAppRequestError")
}

describe("maimemo adapter", () => {
  it("appends the matched spelling to the notepad found by title, keeping its other fields", async () => {
    const maimemo = fakeMaimemo(({ method, path }) => {
      if (path === "/memo/vocabulary/query")
        return ok({ voc: [{ id: "v1", spelling: "serendipity" }] })
      if (path.startsWith("/memo/notepads?")) {
        return ok({ notepads: [{ id: "gone", title: "陪读蛙", status: "DELETED" }, notepad()] })
      }
      if (method === "GET" && path === "/memo/notepads/np1") return ok({ notepad: notepad() })
      if (method === "POST" && path === "/memo/notepads/np1") return ok({ notepad: notepad() })
      throw new Error(`unexpected ${method} ${path}`)
    })
    const notepadIds = new Map<string, string>()

    const result = await saveMaimemoWords({ fetch: maimemo.fetch }, access(), payload, {
      notepadIds,
      now,
    })

    expect(result).toEqual({ ok: true, saved: 1, duplicates: 0 })
    expect(maimemo.summary()).toEqual([
      "POST /memo/vocabulary/query",
      "GET /memo/notepads?limit=10&offset=0",
      "GET /memo/notepads/np1",
      "POST /memo/notepads/np1",
    ])
    expect(maimemo.calls[0]!.body).toEqual({ spellings: ["Serendipity", "serendipity"] })
    expect(maimemo.calls[3]!.body).toEqual({
      id: "np1",
      notepad: {
        status: "UNPUBLISHED",
        content: "# 2026-12-13\napple\n# 2026-12-14\nserendipity",
        title: "陪读蛙",
        brief: "Words from Read Frog",
        tags: ["mine"],
      },
    })
    expect(notepadIds.get("陪读蛙")).toBe("np1")
    for (const call of maimemo.calls) {
      expect(call.init.headers).toMatchObject({ Authorization: "Bearer tok" })
      expect(call.init.credentials).toBe("omit")
    }
  })

  it("makes an unpublished notepad in chapter mode when there is none", async () => {
    const maimemo = fakeMaimemo(({ method, path }) => {
      if (path === "/memo/vocabulary/query") return ok({ voc: [{ id: "v1", spelling: "apple" }] })
      if (path.startsWith("/memo/notepads?")) return ok({ notepads: [] })
      if (method === "POST" && path === "/memo/notepads") {
        return ok({ notepad: notepad({ id: "new" }) })
      }
      throw new Error(`unexpected ${method} ${path}`)
    })
    const notepadIds = new Map<string, string>()

    const result = await saveMaimemoWords(
      { fetch: maimemo.fetch },
      access(),
      { ...payload, words: ["apple"] },
      { notepadIds, now },
    )

    expect(result).toEqual({ ok: true, saved: 1, duplicates: 0 })
    expect(maimemo.calls.at(-1)!.body).toEqual({
      notepad: {
        status: "UNPUBLISHED",
        content: "# 2026-12-14\napple",
        title: "陪读蛙",
        brief: "Words from Read Frog",
        tags: [],
      },
    })
    expect(notepadIds.get("陪读蛙")).toBe("new")
  })

  it("pages through the notepads until it finds the title", async () => {
    const page = (offset: number) =>
      Array.from({ length: 10 }, (_, index) => ({
        id: `other-${offset + index}`,
        title: `other ${offset + index}`,
        status: "UNPUBLISHED",
      }))
    const maimemo = fakeMaimemo(({ method, path }) => {
      if (path === "/memo/vocabulary/query") return ok({ voc: [{ id: "v", spelling: "apple" }] })
      if (path === "/memo/notepads?limit=10&offset=0") return ok({ notepads: page(0) })
      if (path === "/memo/notepads?limit=10&offset=10") return ok({ notepads: [notepad()] })
      if (method === "GET" && path === "/memo/notepads/np1") return ok({ notepad: notepad() })
      throw new Error(`unexpected ${method} ${path}`)
    })

    const result = await saveMaimemoWords(
      { fetch: maimemo.fetch },
      access(),
      { ...payload, words: ["apple"] },
      { notepadIds: new Map(), now },
    )

    // Already there: nothing is written.
    expect(result).toEqual({ ok: true, saved: 0, duplicates: 1 })
    expect(maimemo.summary()).toEqual([
      "POST /memo/vocabulary/query",
      "GET /memo/notepads?limit=10&offset=0",
      "GET /memo/notepads?limit=10&offset=10",
      "GET /memo/notepads/np1",
    ])
  })

  it("reads a notepad's words in the shape Maimemo's spec gives too", async () => {
    const documented = notepad({
      list: [
        { type: "CHAPTER", data: { chapter: "2026-12-13" } },
        { type: "WORD", data: { chapter: "2026-12-13", word: "apple" } },
      ],
    })
    const maimemo = fakeMaimemo(({ method, path }) => {
      if (path === "/memo/vocabulary/query") return ok({ voc: [{ id: "v", spelling: "apple" }] })
      if (path.startsWith("/memo/notepads?")) return ok({ notepads: [documented] })
      if (method === "GET" && path === "/memo/notepads/np1") return ok({ notepad: documented })
      throw new Error(`unexpected ${method} ${path}`)
    })

    const result = await saveMaimemoWords(
      { fetch: maimemo.fetch },
      access(),
      { ...payload, words: ["apple"] },
      { notepadIds: new Map(), now },
    )

    expect(result).toEqual({ ok: true, saved: 0, duplicates: 1 })
  })

  it("finds the notepad again by title when the one it knew is gone", async () => {
    const maimemo = fakeMaimemo(({ method, path }) => {
      if (path === "/memo/vocabulary/query") return ok({ voc: [{ id: "v", spelling: "pear" }] })
      if (method === "GET" && path === "/memo/notepads/old") return { status: 404, body: {} }
      if (path.startsWith("/memo/notepads?")) return ok({ notepads: [notepad()] })
      if (path === "/memo/notepads/np1") return ok({ notepad: notepad() })
      throw new Error(`unexpected ${method} ${path}`)
    })
    const notepadIds = new Map([["陪读蛙", "old"]])

    const result = await saveMaimemoWords(
      { fetch: maimemo.fetch },
      access(),
      { ...payload, words: ["pear"] },
      { notepadIds, now },
    )

    expect(result).toEqual({ ok: true, saved: 1, duplicates: 0 })
    expect(notepadIds.get("陪读蛙")).toBe("np1")
  })

  it("rejects a word Maimemo does not know, before touching the notepad", async () => {
    const maimemo = fakeMaimemo(() => ok({ voc: [] }))

    expect(
      await caught(
        saveMaimemoWords(
          { fetch: maimemo.fetch },
          access(),
          { ...payload, words: ["doomscrolling"] },
          {
            notepadIds: new Map(),
            now,
          },
        ),
      ),
    ).toEqual({ kind: "rejected", reason: "unknown_word", word: "doomscrolling" })
    expect(maimemo.calls).toHaveLength(1)
  })

  it("renews a token Maimemo refuses, once, and sends the call again", async () => {
    const maimemo = fakeMaimemo((call) => (bearer(call) === "Bearer tok" ? unauthorized : ok({})))
    const tokens = access()

    await listMaimemoNotepadTitles({ fetch: maimemo.fetch }, tokens)

    expect(tokens.renew).toHaveBeenCalledOnce()
    expect(tokens.renew).toHaveBeenCalledWith("tok")
    expect(maimemo.calls.map(bearer)).toEqual(["Bearer tok", "Bearer renewed"])
  })

  it("renews on Maimemo's unauthorized answer that comes with a 200", async () => {
    const maimemo = fakeMaimemo((call) =>
      bearer(call) === "Bearer tok" ? { ...unauthorized, status: 200 } : ok({}),
    )
    const tokens = access()

    await listMaimemoNotepadTitles({ fetch: maimemo.fetch }, tokens)

    expect(tokens.renew).toHaveBeenCalledOnce()
    expect(maimemo.calls).toHaveLength(2)
  })

  it("says to connect again when Maimemo refuses the renewed token too", async () => {
    const maimemo = fakeMaimemo(() => unauthorized)
    const tokens = access()

    expect(await caught(listMaimemoNotepadTitles({ fetch: maimemo.fetch }, tokens))).toEqual({
      kind: "needs_setup",
      reason: "not_connected",
      status: 401,
      code: "common_unauthorized",
      message: "common_unauthorized: Authorization failed",
    })
    expect(tokens.renew).toHaveBeenCalledOnce()
    expect(maimemo.calls).toHaveLength(2)
  })

  // What Maimemo answered every call from the extension until its Origin was taken off
  // (2026-12-18): connecting again wouldn't have helped.
  it("says what Maimemo said, without renewing, when it forbids the call", async () => {
    const maimemo = fakeMaimemo(() => ({
      status: 403,
      body: {
        errors: [
          {
            code: "common_permission_denied",
            msg: "Permission denied",
            info: "request origin not match to application homepage_url",
          },
        ],
        success: false,
      },
    }))
    const tokens = access()

    expect(await caught(listMaimemoNotepadTitles({ fetch: maimemo.fetch }, tokens))).toEqual({
      kind: "rejected",
      reason: "permission_denied",
      status: 403,
      code: "common_permission_denied",
      message:
        "common_permission_denied: Permission denied: request origin not match to application homepage_url",
    })
    expect(tokens.renew).not.toHaveBeenCalled()
  })

  it("is forbidden on a 403 that says nothing", async () => {
    const maimemo = fakeMaimemo(() => ({ status: 403, body: {} }))

    expect(await caught(listMaimemoNotepadTitles({ fetch: maimemo.fetch }, access()))).toEqual({
      kind: "rejected",
      reason: "permission_denied",
      status: 403,
    })
  })

  it("is unavailable when rate limited, on a server error, or offline", async () => {
    const limited = fakeMaimemo(() => ({ status: 429, body: {} }))
    expect(
      await caught(listMaimemoNotepadTitles({ fetch: limited.fetch }, access())),
    ).toMatchObject({ kind: "unavailable", reason: "rate_limited" })

    const broken = fakeMaimemo(() => ({ status: 503, body: {} }))
    expect(await caught(listMaimemoNotepadTitles({ fetch: broken.fetch }, access()))).toMatchObject(
      { kind: "unavailable", reason: "http_error" },
    )

    const offline = vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError("Failed to fetch")
    })
    expect(await caught(listMaimemoNotepadTitles({ fetch: offline }, access()))).toMatchObject({
      kind: "unavailable",
      reason: "http_error",
    })
  })

  it("rejects what Maimemo refuses otherwise, keeping its message", async () => {
    const maimemo = fakeMaimemo(() => ({
      status: 400,
      body: { errors: [{ code: "invalid_param", msg: "bad" }], success: false },
    }))

    expect(await caught(listMaimemoNotepadTitles({ fetch: maimemo.fetch }, access()))).toEqual({
      kind: "rejected",
      reason: "unknown",
      status: 400,
      code: "invalid_param",
      message: "invalid_param: bad",
    })
  })
})
