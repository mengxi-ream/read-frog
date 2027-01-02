import type { MaimemoAccess } from "../maimemo/client"
import { describe, expect, it, vi } from "vitest"
import {
  createMaimemoNotepad,
  listMaimemoNotepads,
  MAIMEMO_API_BASE,
  saveMaimemoWords,
} from "../maimemo/client"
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

const payload = { notepadId: "np1", words: ["Serendipity"] }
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

/** Maimemo knowing `words`, and answering for notepad np1 with `read`, then `write`. */
function savingMaimemo(
  words: string[],
  read: { status?: number; body: unknown },
  write: { status?: number; body: unknown } = ok({ notepad: notepad() }),
) {
  return fakeMaimemo(({ method, path }) => {
    if (path === "/memo/vocabulary/query") {
      return ok({ voc: words.map((spelling, index) => ({ id: `v${index}`, spelling })) })
    }
    if (method === "GET" && path === "/memo/notepads/np1") return read
    if (method === "POST" && path === "/memo/notepads/np1") return write
    throw new Error(`unexpected ${method} ${path}`)
  })
}

const writes = (calls: Call[]) =>
  calls.filter((call) => call.method === "POST" && call.path === "/memo/notepads/np1")

describe("saving words to a Maimemo notepad", () => {
  it("adds the matched spelling to the notepad found by id alone, keeping its other fields", async () => {
    const maimemo = savingMaimemo(["serendipity"], ok({ notepad: notepad() }))

    const result = await saveMaimemoWords({ fetch: maimemo.fetch }, access(), payload, { now })

    expect(result).toEqual({ ok: true, saved: 1, duplicates: 0, notepadTitle: "陪读蛙" })
    // The lookup and the read go out together; no list is asked for.
    expect([...maimemo.summary().slice(0, 2)].sort()).toEqual([
      "GET /memo/notepads/np1",
      "POST /memo/vocabulary/query",
    ])
    expect(maimemo.summary()).toHaveLength(3)
    expect(maimemo.calls.find((call) => call.path === "/memo/vocabulary/query")!.body).toEqual({
      spellings: ["Serendipity", "serendipity"],
    })
    expect(writes(maimemo.calls)[0]!.body).toEqual({
      id: "np1",
      notepad: {
        status: "UNPUBLISHED",
        content: "# 2026-12-13\napple\n# 2026-12-14\nserendipity",
        title: "陪读蛙",
        brief: "Words from Read Frog",
        tags: ["mine"],
      },
    })
    for (const call of maimemo.calls) {
      expect(call.init.headers).toMatchObject({ Authorization: "Bearer tok" })
      expect(call.init.credentials).toBe("omit")
    }
  })

  it("saves to a notepad renamed in Maimemo, and gives the title it has now", async () => {
    const renamed = notepad({ title: "英语生词" })
    const maimemo = savingMaimemo(["pear"], ok({ notepad: renamed }), ok({ notepad: renamed }))

    const result = await saveMaimemoWords(
      { fetch: maimemo.fetch },
      access(),
      { ...payload, words: ["pear"] },
      { now },
    )

    expect(result).toEqual({ ok: true, saved: 1, duplicates: 0, notepadTitle: "英语生词" })
    expect(writes(maimemo.calls)[0]!.body.notepad.title).toBe("英语生词")
  })

  it("writes nothing when the notepad has the word, in the shape Maimemo's spec gives too", async () => {
    const documented = notepad({
      list: [
        { type: "CHAPTER", data: { chapter: "2026-12-13" } },
        { type: "WORD", data: { chapter: "2026-12-13", word: "apple" } },
      ],
    })
    const maimemo = savingMaimemo(["apple"], ok({ notepad: documented }))

    const result = await saveMaimemoWords(
      { fetch: maimemo.fetch },
      access(),
      { ...payload, words: ["apple"] },
      { now },
    )

    expect(result).toEqual({ ok: true, saved: 0, duplicates: 1, notepadTitle: "陪读蛙" })
    expect(writes(maimemo.calls)).toEqual([])
  })

  // Deleted, or not in the Maimemo account connected now: nothing to do but pick another.
  it.each([
    { name: "a 404", read: { status: 404, body: {} } },
    {
      name: "a 403",
      read: {
        status: 403,
        body: { errors: [{ code: "common_permission_denied" }], success: false },
      },
    },
    {
      name: "an id Maimemo can't read",
      read: {
        status: 400,
        body: {
          errors: [{ code: "common_invalid_res_id", msg: "Invalid resource id" }],
          success: false,
        },
      },
    },
    { name: "a deleted notepad", read: ok({ notepad: notepad({ status: "DELETED" }) }) },
  ])("says the notepad can't be used, writing nothing, on $name", async ({ read }) => {
    const maimemo = savingMaimemo(["serendipity"], read)

    expect(
      await caught(saveMaimemoWords({ fetch: maimemo.fetch }, access(), payload, { now })),
    ).toMatchObject({ kind: "needs_setup", reason: "notepad_missing" })
    expect(writes(maimemo.calls)).toEqual([])
  })

  it("says the notepad can't be used when Maimemo refuses the write as gone", async () => {
    const maimemo = savingMaimemo(["serendipity"], ok({ notepad: notepad() }), {
      status: 404,
      body: {},
    })

    expect(
      await caught(saveMaimemoWords({ fetch: maimemo.fetch }, access(), payload, { now })),
    ).toMatchObject({ kind: "needs_setup", reason: "notepad_missing", status: 404 })
  })

  it("leaves out the words Maimemo's dictionary lacks, saves the rest and says which", async () => {
    const maimemo = savingMaimemo(["cite", "hastily"], ok({ notepad: notepad() }))

    const result = await saveMaimemoWords(
      { fetch: maimemo.fetch },
      access(),
      { ...payload, words: ["zzzq", "Cite", "hastily", "qqqz"] },
      { now },
    )

    expect(result).toEqual({
      ok: true,
      saved: 2,
      duplicates: 0,
      notepadTitle: "陪读蛙",
      notSaved: {
        noteIndexes: [0, 3],
        words: ["zzzq", "qqqz"],
        error: { kind: "rejected", reason: "unknown_word", word: "zzzq" },
      },
    })
    const [write] = writes(maimemo.calls)
    expect(write!.body.notepad.content).toContain("cite")
    expect(write!.body.notepad.content).toContain("hastily")
    expect(write!.body.notepad.content).not.toContain("zzzq")
  })

  it("says which words it lacks when the notepad already has the others", async () => {
    const maimemo = savingMaimemo(
      ["apple"],
      ok({ notepad: notepad({ list: [{ type: "WORD", word: "apple" }] }) }),
    )

    const result = await saveMaimemoWords(
      { fetch: maimemo.fetch },
      access(),
      { ...payload, words: ["apple", "zzzq"] },
      { now },
    )

    expect(result).toMatchObject({
      saved: 0,
      duplicates: 1,
      notSaved: { noteIndexes: [1], words: ["zzzq"] },
    })
    expect(writes(maimemo.calls)).toEqual([])
  })

  // What a notice names: as they were sent, so a capital is kept, and no word twice.
  it("names the words it lacks once each, in the order they were sent", async () => {
    const maimemo = savingMaimemo(["cite"], ok({ notepad: notepad() }))

    const result = await saveMaimemoWords(
      { fetch: maimemo.fetch },
      access(),
      { ...payload, words: ["Qwzx", "cite", "zzzq", "qwzx", "Qwzx"] },
      { now },
    )

    expect(result.notSaved).toMatchObject({
      noteIndexes: [0, 2, 3, 4],
      words: ["Qwzx", "zzzq", "qwzx"],
    })
  })

  it("tells the word lookup's failure over the notepad's", async () => {
    const unknownWord = savingMaimemo([], { status: 404, body: {} })
    expect(
      await caught(saveMaimemoWords({ fetch: unknownWord.fetch }, access(), payload, { now })),
    ).toEqual({ kind: "rejected", reason: "unknown_word", word: "Serendipity" })

    // Maimemo refusing Read Frog altogether refuses the read too.
    const forbidden = fakeMaimemo(() => ({ status: 403, body: {} }))
    expect(
      await caught(saveMaimemoWords({ fetch: forbidden.fetch }, access(), payload, { now })),
    ).toMatchObject({ kind: "rejected", reason: "permission_denied" })
    expect(writes(forbidden.calls)).toEqual([])
  })
})

describe("listing and making Maimemo notepads", () => {
  it("lists every notepad but deleted ones and the favorites, ten at a time", async () => {
    const page = Array.from({ length: 10 }, (_, index) => ({
      id: `np-${index}`,
      title: `notepad ${index}`,
      status: index === 3 ? "DELETED" : "UNPUBLISHED",
      type: index === 4 ? "FAVORITE" : "NOTEPAD",
      created_time: "2026-12-18T22:00:47.816Z",
    }))
    const maimemo = fakeMaimemo(({ path }) => {
      if (path === "/memo/notepads?limit=10&offset=0") return ok({ notepads: page })
      if (path === "/memo/notepads?limit=10&offset=10") {
        return ok({ notepads: [{ id: "np-10", title: "陪读蛙", status: "PUBLISHED" }] })
      }
      throw new Error(`unexpected ${path}`)
    })

    const notepads = await listMaimemoNotepads({ fetch: maimemo.fetch }, access())

    expect(notepads.map(({ id }) => id)).toEqual([
      "np-0",
      "np-1",
      "np-2",
      "np-5",
      "np-6",
      "np-7",
      "np-8",
      "np-9",
      "np-10",
    ])
    expect(notepads[0]).toEqual({
      id: "np-0",
      title: "notepad 0",
      createdAt: "2026-12-18T22:00:47.816Z",
    })
    expect(notepads.at(-1)).toEqual({ id: "np-10", title: "陪读蛙", createdAt: null })
    expect(maimemo.calls).toHaveLength(2)
  })

  it("gives no list at all when a later page fails", async () => {
    const full = Array.from({ length: 10 }, (_, index) => ({
      id: `np-${index}`,
      title: `n${index}`,
    }))
    const maimemo = fakeMaimemo(({ path }) =>
      path.endsWith("offset=0") ? ok({ notepads: full }) : { status: 429, body: {} },
    )

    expect(await caught(listMaimemoNotepads({ fetch: maimemo.fetch }, access()))).toMatchObject({
      kind: "unavailable",
      reason: "rate_limited",
    })
  })

  it("makes an unpublished notepad holding only the day's chapter", async () => {
    const maimemo = fakeMaimemo(({ method, path }) => {
      if (method === "POST" && path === "/memo/notepads") {
        return ok({
          notepad: {
            id: "np-new",
            title: "陪读蛙",
            status: "UNPUBLISHED",
            created_time: "2026-12-14T01:30:00.000Z",
          },
        })
      }
      throw new Error(`unexpected ${method} ${path}`)
    })

    const made = await createMaimemoNotepad({ fetch: maimemo.fetch }, access(), {
      title: "陪读蛙",
      brief: "Words from Read Frog",
      now,
    })

    expect(made).toEqual({ id: "np-new", title: "陪读蛙", createdAt: "2026-12-14T01:30:00.000Z" })
    expect(maimemo.calls[0]!.body).toEqual({
      notepad: {
        status: "UNPUBLISHED",
        content: "# 2026-12-14",
        title: "陪读蛙",
        brief: "Words from Read Frog",
        tags: [],
      },
    })
  })

  // As Maimemo answered an account with one notepad (2026-12-19).
  it("says when Maimemo makes no more notepads for the account", async () => {
    const maimemo = fakeMaimemo(() => ({
      status: 400,
      body: {
        errors: [{ code: "notepad_invalid_notepad_count", msg: "我的词本数量已达上限", info: "" }],
        success: false,
      },
    }))

    expect(
      await caught(
        createMaimemoNotepad({ fetch: maimemo.fetch }, access(), {
          title: "陪读蛙",
          brief: "",
          now,
        }),
      ),
    ).toEqual({
      kind: "rejected",
      reason: "notepad_limit",
      status: 400,
      code: "notepad_invalid_notepad_count",
      message: "notepad_invalid_notepad_count: 我的词本数量已达上限",
    })
  })
})

describe("maimemo calls", () => {
  it("renews a token Maimemo refuses, once, and sends the call again", async () => {
    const maimemo = fakeMaimemo((call) => (bearer(call) === "Bearer tok" ? unauthorized : ok({})))
    const tokens = access()

    await listMaimemoNotepads({ fetch: maimemo.fetch }, tokens)

    expect(tokens.renew).toHaveBeenCalledOnce()
    expect(tokens.renew).toHaveBeenCalledWith("tok")
    expect(maimemo.calls.map(bearer)).toEqual(["Bearer tok", "Bearer renewed"])
  })

  it("renews on Maimemo's unauthorized answer that comes with a 200", async () => {
    const maimemo = fakeMaimemo((call) =>
      bearer(call) === "Bearer tok" ? { ...unauthorized, status: 200 } : ok({}),
    )
    const tokens = access()

    await listMaimemoNotepads({ fetch: maimemo.fetch }, tokens)

    expect(tokens.renew).toHaveBeenCalledOnce()
    expect(maimemo.calls).toHaveLength(2)
  })

  it("says to connect again when Maimemo refuses the renewed token too", async () => {
    const maimemo = fakeMaimemo(() => unauthorized)
    const tokens = access()

    expect(await caught(listMaimemoNotepads({ fetch: maimemo.fetch }, tokens))).toEqual({
      kind: "needs_setup",
      reason: "not_connected",
      status: 401,
      code: "common_unauthorized",
      message: "common_unauthorized: Authorization failed",
    })
    expect(tokens.renew).toHaveBeenCalledOnce()
    expect(maimemo.calls).toHaveLength(2)
  })

  // What Maimemo answered every call with the extension's Origin until it let
  // `*extension://` origins in for our app (2026-12-18): connecting again
  // wouldn't have helped.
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

    expect(await caught(listMaimemoNotepads({ fetch: maimemo.fetch }, tokens))).toEqual({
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

    expect(await caught(listMaimemoNotepads({ fetch: maimemo.fetch }, access()))).toEqual({
      kind: "rejected",
      reason: "permission_denied",
      status: 403,
    })
  })

  it("is unavailable when rate limited, on a server error, or offline", async () => {
    const limited = fakeMaimemo(() => ({ status: 429, body: {} }))
    expect(await caught(listMaimemoNotepads({ fetch: limited.fetch }, access()))).toMatchObject({
      kind: "unavailable",
      reason: "rate_limited",
    })

    const broken = fakeMaimemo(() => ({ status: 503, body: {} }))
    expect(await caught(listMaimemoNotepads({ fetch: broken.fetch }, access()))).toMatchObject({
      kind: "unavailable",
      reason: "http_error",
    })

    const offline = vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError("Failed to fetch")
    })
    expect(await caught(listMaimemoNotepads({ fetch: offline }, access()))).toMatchObject({
      kind: "unavailable",
      reason: "http_error",
    })
  })

  it("rejects what Maimemo refuses otherwise, keeping its message", async () => {
    const maimemo = fakeMaimemo(() => ({
      status: 400,
      body: { errors: [{ code: "invalid_param", msg: "bad" }], success: false },
    }))

    expect(await caught(listMaimemoNotepads({ fetch: maimemo.fetch }, access()))).toEqual({
      kind: "rejected",
      reason: "unknown",
      status: 400,
      code: "invalid_param",
      message: "invalid_param: bad",
    })
  })
})
