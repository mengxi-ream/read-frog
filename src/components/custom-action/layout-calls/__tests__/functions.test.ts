import type { LayoutCall, LayoutCallResult } from "@read-frog/layout-engine/contract"
import type { SaveNoteRequest, SaveNoteResult } from "../../use-save-note"
import type { LayoutCallDeps } from "../functions"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type {
  ConnectedAppError,
  ConnectedAppSavePayload,
  ConnectedAppSaveResult,
} from "@/utils/connected-apps/types"
import { ORPCError } from "@orpc/client"
import { QueryClient } from "@tanstack/react-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createLayoutQueries } from "@/utils/layout-calls/queries"
import { createCustomActionFunctions, createLayoutCallRunner } from "../functions"

const analytics = vi.hoisted(() => ({
  trackNoteSaveRequested: vi.fn<(event: unknown) => void>(),
  trackNoteSaveCompleted: vi.fn<(event: unknown) => void>(),
}))
vi.mock("@/utils/note-save/analytics", () => analytics)
// The words a failed save to an app gets, which the toasts' tests cover.
vi.mock("../../connected-app-toasts", () => ({
  getConnectedAppErrorText: (app: string, error: ConnectedAppError) => ({
    title: `${app}: ${error.reason}`,
  }),
}))

const ORIGIN = { kind: "web", url: "https://example.com/post", title: "A post" } as never

const ACTION: SelectionToolbarCustomAction = {
  id: "action-1",
  name: "Words",
  enabled: true,
  icon: "tabler:book",
  providerId: "provider",
  systemPrompt: "",
  prompt: "",
  outputSchema: [
    { id: "field-word", name: "Word", type: "string", description: "" },
    { id: "field-meaning", name: "Meaning", type: "string", description: "" },
  ],
  notebaseConnection: {
    notebaseId: "n-action",
    notebaseNameSnapshot: "Vocabulary",
    connectedAccount: { id: "user", name: "Reader", email: "reader@example.com" },
    mappings: [
      {
        id: "m1",
        localFieldId: "field-word",
        notebaseColumnId: "c1",
        notebaseColumnNameSnapshot: "Word",
      },
    ],
  },
}

const validation = () => new ORPCError("CELL_VALIDATION_FAILED", { status: 422 })
const noteLimit = () => new ORPCError("NOTE_LIMIT_EXCEEDED", { status: 403 })
const unauthorized = () => new ORPCError("UNAUTHORIZED", { status: 401 })
const notFound = () => new ORPCError("NOT_FOUND", { status: 404 })

/** A promise settled from outside, for a request that is still on its way. */
function deferred<Value>() {
  let resolve!: (value: Value) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<Value>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

function setup(overrides: { actions?: SelectionToolbarCustomAction[] } = {}) {
  // Who is signed in, as the account says when a read asks.
  const user: { id: string | null } = { id: "user-a" }
  const profiles = vi.fn<() => Promise<{ profiles: unknown[]; skipped?: string[] }>>(async () => ({
    profiles: [],
  }))
  const lookup = vi.fn<(input: { values: unknown[] }) => Promise<{ items: unknown[] }>>(
    async ({ values }) => ({ items: values.map((value) => ({ value })) }),
  )
  const create = vi.fn<(input: unknown, options?: unknown) => Promise<unknown>>(async () => ({}))
  const createMany = vi.fn<(input: unknown, options?: unknown) => Promise<unknown>>(
    async () => ({}),
  )
  const saveToApp = vi.fn<(payload: ConnectedAppSavePayload) => Promise<ConnectedAppSaveResult>>(
    async () => ({ ok: true }) as ConnectedAppSaveResult,
  )
  const saveNotes = vi.fn<(request: SaveNoteRequest) => Promise<SaveNoteResult>>(async () => ({
    outcome: "saved",
    destination: "notebase",
  }))
  const notices = {
    signInToSave: vi.fn<() => void>(),
    notebaseMissing: vi.fn<() => void>(),
    noteLimitReached: vi.fn<() => void>(),
    notebaseFailed: vi.fn<(notSaved: number, error: unknown) => void>(),
    appFailed: vi.fn<(app: string, error: ConnectedAppError) => void>(),
    appPartlySaved:
      vi.fn<
        (app: string, notSaved: number, error: ConnectedAppError, words?: readonly string[]) => void
      >(),
  }
  const actions = overrides.actions ?? [ACTION]
  const queries = createLayoutQueries(new QueryClient())
  const dialogClosed = vi.fn<() => Promise<void>>(async () => {})
  const deps: LayoutCallDeps = {
    client: { vocab: { profiles }, notebaseRow: { lookup, create, createMany } } as never,
    queries,
    saveToApp,
    findAction: (id) => actions.find((action) => action.id === id) ?? null,
    saveNotes,
    dialogClosed,
    readUserId: async () => user.id,
    getOrigin: () => ORIGIN,
    surface: "selection_toolbar",
    notices,
  }
  const functions = createCustomActionFunctions(deps)
  return {
    functions,
    run: createLayoutCallRunner(functions),
    queries,
    dialogClosed,
    user,
    profiles,
    lookup,
    create,
    createMany,
    saveToApp,
    saveNotes,
    notices,
  }
}

const call = (name: string, args: LayoutCall["args"]): LayoutCall => ({ name, args })
const add = (notebase: string, cells: LayoutCall["args"]) =>
  call("notebase.add", { notebase, ...cells })
const DONE: LayoutCallResult = { ok: true }
const NOT_DONE: LayoutCallResult = { ok: false }
/** A read that failed: the card keeps what it showed, and asks again. */
const READ_FAILED: LayoutCallResult = { ok: false, error: "" }
const FAILED: LayoutCallResult = { ok: false, error: "connectedApps.toast.notSaved" }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

beforeEach(() => {
  analytics.trackNoteSaveRequested.mockClear()
  analytics.trackNoteSaveCompleted.mockClear()
})

describe("vocab.profile", () => {
  it("answers each language from one request, whatever region its tag names", async () => {
    const { run, profiles } = setup()
    profiles.mockResolvedValue({
      profiles: [
        { lang: "en", level: "B2" },
        { lang: "ja", level: "A2", testedWords: 1200 },
      ],
    })

    await expect(
      run([
        call("vocab.profile", { lang: "en-US" }),
        call("vocab.profile", { lang: "JA" }),
        call("vocab.profile", { lang: "fr" }),
      ]),
    ).resolves.toEqual([
      { ok: true, value: { level: "B2" } },
      { ok: true, value: { level: "A2", testedWords: 1200 } },
      NOT_DONE,
    ])
    await run([call("vocab.profile", { lang: "en" })])
    expect(profiles).toHaveBeenCalledTimes(1)
  })

  it("does not show a level the reader was only started at", async () => {
    const { run, profiles } = setup()
    profiles.mockResolvedValue({
      profiles: [
        { lang: "en", level: "unsure" },
        { lang: "ja", level: "unsure", testedWords: 800 },
      ],
    })

    await expect(
      run([call("vocab.profile", { lang: "en" }), call("vocab.profile", { lang: "ja" })]),
    ).resolves.toEqual([NOT_DONE, { ok: true, value: { testedWords: 800 } }])
  })

  it("shows nothing of a language the reader is not learning, though the server keeps its level", async () => {
    const { run, profiles } = setup()
    profiles.mockResolvedValue({
      profiles: [
        { lang: "en", level: "B2", testedWords: 900 },
        { lang: "ja", level: "A2" },
      ],
      skipped: ["en", "ko"],
    })

    await expect(
      run([
        call("vocab.profile", { lang: "en" }),
        call("vocab.profile", { lang: "en-US" }),
        call("vocab.profile", { lang: "ja" }),
        call("vocab.profile", { lang: "ko" }),
      ]),
    ).resolves.toEqual([NOT_DONE, NOT_DONE, { ok: true, value: { level: "A2" } }, NOT_DONE])
  })

  // Each script of Chinese has a level of its own on the server.
  it.each([
    {
      name: "Simplified, with a level kept",
      profiles: [
        { lang: "zh-Hans", level: "A2" },
        { lang: "zh-Hant", level: "B1" },
      ],
      skipped: ["zh-Hans"],
      levels: { "zh-Hans": null, "zh-Hant": "B1", zh: null },
    },
    {
      name: "Traditional, with a level kept",
      profiles: [
        { lang: "zh-Hans", level: "A2" },
        { lang: "zh-Hant", level: "B1" },
      ],
      skipped: ["zh-Hant"],
      levels: { "zh-Hans": "A2", "zh-Hant": null, zh: "A2" },
    },
    {
      name: "Simplified, which never had a level",
      profiles: [{ lang: "zh-Hant", level: "B1" }],
      skipped: ["zh-Hans"],
      levels: { "zh-Hans": null, "zh-Hant": "B1", zh: "B1" },
    },
  ])(
    "does not show the other Chinese's level for the one the reader is not learning: $name",
    async ({ profiles: levelsKept, skipped, levels }) => {
      const { run, profiles } = setup()
      profiles.mockResolvedValue({ profiles: levelsKept, skipped })

      await expect(
        run(Object.keys(levels).map((lang) => call("vocab.profile", { lang }))),
      ).resolves.toEqual(
        Object.values(levels).map((level) =>
          level === null ? NOT_DONE : { ok: true, value: { level } },
        ),
      )
    },
  )

  // A tag with a region names a script of Chinese: Taiwan's is Traditional,
  // whichever of the two the reader's list has first.
  it.each([
    { lang: "zh-TW", level: "B1" },
    { lang: "zh-HK", level: "B1" },
    { lang: "zh_TW", level: "B1" },
    { lang: "zh-Hant-TW", level: "B1" },
    { lang: "zh-CN", level: "A2" },
    { lang: "zh-SG", level: "A2" },
    { lang: "zh-Hans-CN", level: "A2" },
    { lang: "cmn", level: "A2" },
  ])("reads $lang as the script it is written in", async ({ lang, level }) => {
    for (const order of [
      ["zh-Hans", "zh-Hant"],
      ["zh-Hant", "zh-Hans"],
    ]) {
      const { run, profiles } = setup()
      const levels: Record<string, string> = { "zh-Hans": "A2", "zh-Hant": "B1" }
      profiles.mockResolvedValue({
        profiles: order.map((tag) => ({ lang: tag, level: levels[tag] })),
      })

      await expect(run([call("vocab.profile", { lang })])).resolves.toEqual([
        { ok: true, value: { level } },
      ])
    }
  })

  it("shows nothing for a Chinese the reader is not learning, named by its region", async () => {
    const { run, profiles } = setup()
    profiles.mockResolvedValue({
      profiles: [
        { lang: "zh-Hans", level: "A2" },
        { lang: "zh-Hant", level: "B1" },
      ],
      skipped: ["zh-Hant"],
    })

    await expect(
      run([call("vocab.profile", { lang: "zh-TW" }), call("vocab.profile", { lang: "zh-CN" })]),
    ).resolves.toEqual([NOT_DONE, { ok: true, value: { level: "A2" } }])
  })

  it("shows nothing for the other script, a language of its own, or a tag that names none", async () => {
    const { run, profiles } = setup()
    profiles.mockResolvedValue({
      profiles: [
        { lang: "zh-Hans", level: "A2" },
        { lang: "pt-BR", level: "B1" },
      ],
    })

    await expect(
      run(
        ["zh-TW", "yue", "zh-yue", "und", "not a language", "pt-PT", "pt"].map((lang) =>
          call("vocab.profile", { lang }),
        ),
      ),
    ).resolves.toEqual([
      NOT_DONE,
      NOT_DONE,
      NOT_DONE,
      NOT_DONE,
      NOT_DONE,
      // One language in one script, whatever the region.
      { ok: true, value: { level: "B1" } },
      { ok: true, value: { level: "B1" } },
    ])
  })

  it("takes the variety a tag names over another of its language", async () => {
    const { run, profiles } = setup()
    profiles.mockResolvedValue({
      profiles: [
        { lang: "pt-BR", level: "B1" },
        { lang: "pt-PT", level: "C1" },
      ],
    })

    await expect(
      run(["pt-PT", "pt-BR", "pt"].map((lang) => call("vocab.profile", { lang }))),
    ).resolves.toEqual([
      { ok: true, value: { level: "C1" } },
      { ok: true, value: { level: "B1" } },
      { ok: true, value: { level: "B1" } },
    ])
  })

  // Not every page is told when a level changes (queries.ts): one read is not kept long.
  it("asks for the levels again after a minute, and for a Notebase's notes after five", async () => {
    vi.useFakeTimers()
    try {
      const { run, profiles, lookup } = setup()
      profiles.mockResolvedValue({ profiles: [{ lang: "en", level: "B2" }] })
      const reads = [
        call("vocab.profile", { lang: "en" }),
        call("notebase.find", { notebase: "n1", values: ["cite"] }),
      ]

      await run(reads)
      await vi.advanceTimersByTimeAsync(59_000)
      await run(reads)
      expect([profiles, lookup].map((mock) => mock.mock.calls.length)).toEqual([1, 1])

      await vi.advanceTimersByTimeAsync(2_000)
      await run(reads)
      expect([profiles, lookup].map((mock) => mock.mock.calls.length)).toEqual([2, 1])

      await vi.advanceTimersByTimeAsync(4 * 60_000)
      await run(reads)
      expect(lookup).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("says the profiles could not be read, and asks again the next time", async () => {
    const { run, profiles } = setup()
    profiles.mockRejectedValueOnce(new Error("offline"))
    profiles.mockResolvedValue({ profiles: [{ lang: "en", level: "C1" }] })
    const levels = [call("vocab.profile", { lang: "en" }), call("vocab.profile", { lang: "fr" })]

    await expect(run(levels)).resolves.toEqual([READ_FAILED, READ_FAILED])
    await expect(run(levels)).resolves.toEqual([{ ok: true, value: { level: "C1" } }, NOT_DONE])
  })

  // The account says someone is signed in, the server that nobody is: the
  // levels shown are nobody's to see, and asking again brings none.
  it("has no value once the server says nobody is signed in", async () => {
    const { run, profiles } = setup()
    profiles.mockRejectedValueOnce(unauthorized())

    await expect(run([call("vocab.profile", { lang: "en" })])).resolves.toEqual([NOT_DONE])
  })
})

describe("reads, by account", () => {
  const reads = [
    call("vocab.profile", { lang: "en" }),
    call("notebase.find", { notebase: "n1", values: ["cite"] }),
  ]

  it("never shows one account what another read, and asks nothing when signed out", async () => {
    const { run, user, profiles, lookup } = setup()
    profiles.mockResolvedValue({ profiles: [{ lang: "en", level: "B2" }] })
    lookup.mockResolvedValue({ items: [{ value: "cite", show: "to quote" }] })
    const ofA = [
      { ok: true, value: { level: "B2" } },
      { ok: true, value: [{ value: "cite", show: "to quote" }] },
    ]
    await expect(run(reads)).resolves.toEqual(ofA)
    await run(reads)
    expect([profiles, lookup].map((mock) => mock.mock.calls.length)).toEqual([1, 1])

    // Another account signed in on this browser, in another tab.
    user.id = "user-b"
    profiles.mockResolvedValue({ profiles: [] })
    lookup.mockResolvedValue({ items: [] })
    await expect(run(reads)).resolves.toEqual([NOT_DONE, { ok: true, value: [] }])
    expect([profiles, lookup].map((mock) => mock.mock.calls.length)).toEqual([2, 2])

    user.id = null
    await expect(run(reads)).resolves.toEqual([NOT_DONE, NOT_DONE])
    expect([profiles, lookup].map((mock) => mock.mock.calls.length)).toEqual([2, 2])

    // The first account again: what it read is still its own.
    user.id = "user-a"
    await expect(run(reads)).resolves.toEqual(ofA)
    expect([profiles, lookup].map((mock) => mock.mock.calls.length)).toEqual([2, 2])
  })

  // A failure has the card keep what it shows. That is right while all of it
  // was read for the account that is signed in, and not once another signed
  // in: what the card shows may then be the first one's.
  it("says a read failed only to the one account the card was read for", async () => {
    const { run, user, profiles, lookup } = setup()
    profiles.mockResolvedValue({ profiles: [{ lang: "en", level: "B2" }] })
    await run(reads)

    const offline = new TypeError("Failed to fetch")
    profiles.mockRejectedValue(offline)
    lookup.mockRejectedValue(offline)
    user.id = "user-b"
    await expect(run(reads)).resolves.toEqual([NOT_DONE, NOT_DONE])

    // The first account again: the card has been another's meanwhile.
    user.id = "user-a"
    await expect(
      run([call("notebase.find", { notebase: "n9", values: ["cite"] })]),
    ).resolves.toEqual([NOT_DONE])
  })

  it("says a read failed after the reader signed out and in again as themselves", async () => {
    const { run, user, lookup } = setup()
    await run(reads)
    user.id = null
    await expect(run(reads)).resolves.toEqual([NOT_DONE, NOT_DONE])

    user.id = "user-a"
    lookup.mockRejectedValue(new TypeError("Failed to fetch"))
    await expect(
      run([call("notebase.find", { notebase: "n9", values: ["cite"] })]),
    ).resolves.toEqual([READ_FAILED])
  })
})

describe("notebase.find", () => {
  it("looks the values up in the column the layout names, and gives what was found", async () => {
    const { run, lookup } = setup()
    lookup.mockResolvedValue({ items: [{ value: "cite", show: "to quote" }] })

    await expect(
      run([
        call("notebase.find", {
          notebase: "n1",
          values: ["cite", "trust"],
          column: "c2",
          show: "c3",
        }),
      ]),
    ).resolves.toEqual([{ ok: true, value: [{ value: "cite", show: "to quote" }] }])
    expect(lookup).toHaveBeenCalledExactlyOnceWith({
      notebaseId: "n1",
      values: ["cite", "trust"],
      columnId: "c2",
      showColumnId: "c3",
    })
  })

  it("asks once for the same question, and again after a note was added to that Notebase", async () => {
    const { run, lookup } = setup()
    const find = call("notebase.find", { notebase: "n1", values: ["cite"] })
    const other = call("notebase.find", { notebase: "n2", values: ["cite"] })

    await run([find, other])
    await run([find, other])
    expect(lookup).toHaveBeenCalledTimes(2)

    await run([add("n1", { c1: "cite" })])
    await run([find, other])
    expect(
      lookup.mock.calls.map(([input]) => (input as never as { notebaseId: string }).notebaseId),
    ).toEqual(["n1", "n2", "n1"])
  })

  // Asking again brings nothing when the server will not take the question:
  // an id it cannot read, nobody signed in, another account's Notebase. It may
  // bring an answer when the request only took too long, came with too many
  // others, or never arrived.
  it.each([
    ["an id the server cannot read", new ORPCError("BAD_REQUEST", { status: 400 }), NOT_DONE],
    ["nobody signed in", unauthorized(), NOT_DONE],
    ["a Notebase the account may not read", new ORPCError("FORBIDDEN", { status: 403 }), NOT_DONE],
    ["a Notebase that is not there", notFound(), NOT_DONE],
    ["a value the server will not look up", validation(), NOT_DONE],
    ["a request that took too long", new ORPCError("TIMEOUT", { status: 408 }), READ_FAILED],
    ["too many requests", new ORPCError("TOO_MANY_REQUESTS", { status: 429 }), READ_FAILED],
    ["a server that broke", new ORPCError("INTERNAL_SERVER_ERROR", { status: 500 }), READ_FAILED],
    ["no connection", new TypeError("Failed to fetch"), READ_FAILED],
  ])("answers a look refused for %s as the engine is to take it", async (_, error, answer) => {
    const { run, lookup } = setup()
    lookup.mockRejectedValue(error)

    await expect(
      run([call("notebase.find", { notebase: "not-an-id", values: ["cite"] })]),
    ).resolves.toEqual([answer])
  })

  // A Notebase that is gone, or another account's, has no notes to show and
  // none that asking again would bring. A look that only failed is told as
  // that: the card keeps the marks it shows, and asks again.
  it("tells a look that failed from a Notebase that is not there, and answers the others", async () => {
    const { run, lookup } = setup()
    lookup.mockImplementation(async (input) => {
      const { notebaseId } = input as never as { notebaseId: string }
      if (notebaseId === "gone") throw notFound()
      if (notebaseId === "offline") throw new TypeError("Failed to fetch")
      return { items: [{ value: "cite" }] }
    })
    const looks = ["gone", "offline", "n1"].map((notebase) =>
      call("notebase.find", { notebase, values: ["cite"] }),
    )

    const answers = [NOT_DONE, READ_FAILED, { ok: true, value: [{ value: "cite" }] }]
    await expect(run(looks)).resolves.toEqual(answers)
    // Neither is kept: both are asked again.
    await expect(run(looks)).resolves.toEqual(answers)
    expect(lookup).toHaveBeenCalledTimes(5)
  })
})

// The engine passes on whatever a layout gives; what a function takes of it is
// decided here (utils/layout-calls/args.ts).
describe("what a layout gives that a function does not take", () => {
  it("asks only about a list's texts and numbers, and shows only text and numbers of a note", async () => {
    const { run, lookup } = setup()
    lookup.mockResolvedValue({
      items: [
        { value: "cite", show: "to quote" },
        { value: 3, show: { src: "rf://media/1", clozes: [] } },
        { value: "trust", show: true },
      ],
    })

    await expect(
      run([
        call("notebase.find", {
          notebase: 7,
          values: ["cite", "", null, 3, { word: "x" }, Number.NaN, true, "trust"],
          column: ["c2"],
          show: "c3",
        }),
      ]),
    ).resolves.toEqual([
      { ok: true, value: [{ value: "cite", show: "to quote" }, { value: 3 }, { value: "trust" }] },
    ])
    // A list as a column's id is none: the Notebase's first column is asked.
    expect(lookup).toHaveBeenCalledExactlyOnceWith({
      notebaseId: "7",
      values: ["cite", 3, "trust"],
      showColumnId: "c3",
    })
  })

  it("takes one value for a list of it, and asks nothing when no value is left", async () => {
    const { run, lookup } = setup()

    await expect(
      run([
        call("notebase.find", { notebase: "n1", values: "cite" }),
        call("notebase.find", { notebase: "n1", values: [] }),
        call("notebase.find", { notebase: "n1", values: [null, " ", { a: 1 }] }),
        call("notebase.find", { notebase: { id: "n1" }, values: ["cite"] }),
        call("vocab.profile", { lang: ["en"] }),
      ]),
    ).resolves.toEqual([
      { ok: true, value: [{ value: "cite" }] },
      NOT_DONE,
      NOT_DONE,
      NOT_DONE,
      NOT_DONE,
    ])
    expect(lookup).toHaveBeenCalledExactlyOnceWith({ notebaseId: "n1", values: ["cite"] })
  })

  // Pressing again cannot help: the trigger says why, and takes no more presses.
  it("saves the fields a note may hold, and refuses a save that holds none, saying why", async () => {
    const { run, create, saveToApp, saveNotes } = setup()
    const refused = (error: string) => ({ ok: false, error, refused: true })

    await expect(
      run([
        add("n1", { c1: "cite", c2: ["a list"], c3: { an: "object" }, c4: 2, c5: false, c6: " " }),
        add("n1", { c1: ["a list"], c2: { an: "object" } }),
        add({ id: "n1" } as never, { c1: "cite" }),
        call("anki.add", { deck: "d", type: "t", Front: { an: "object" } }),
        call("anki.add", { deck: ["d"], type: "t", Front: "cite" }),
        call("maimemo.add", { notepad: "p", word: ["cite"] }),
        call("maimemo.add", { notepad: { id: "p" }, word: "cite" }),
        call("action.save", { action: "action-1", "field-word": ["cite"], "field-meaning": {} }),
      ]),
    ).resolves.toEqual([
      DONE,
      refused("layoutCalls.invalidContent"),
      refused("layoutCalls.notebaseMissing.title"),
      // Nothing was sent to the app, so the words are not the ones for what it would not take.
      refused("layoutCalls.invalidContent"),
      refused("layoutCalls.invalidContent"),
      refused("layoutCalls.invalidContent"),
      refused("layoutCalls.invalidContent"),
      refused("layoutCalls.invalidContent"),
    ])
    expect(create).toHaveBeenCalledExactlyOnceWith(
      {
        notebaseId: "n1",
        data: expect.objectContaining({ cells: { c1: "cite", c4: 2, c5: false } }),
      },
      expect.anything(),
    )
    expect(saveToApp).not.toHaveBeenCalled()
    expect(saveNotes).not.toHaveBeenCalled()
  })

  it("writes a number out where a text is meant, a word included", async () => {
    const { run, saveToApp } = setup()

    await expect(run([call("maimemo.add", { notepad: 42, word: 2026 })])).resolves.toEqual([DONE])
    expect(saveToApp).toHaveBeenCalledExactlyOnceWith({
      app: "maimemo",
      notepadId: "42",
      words: ["2026"],
    })
  })
})

describe("notebase.add", () => {
  it("creates a note from the fields, with where it comes from", async () => {
    const { run, create, createMany } = setup()

    await expect(run([add("n1", { c1: "cite", c2: "to quote" })])).resolves.toEqual([DONE])
    expect(create).toHaveBeenCalledExactlyOnceWith(
      {
        notebaseId: "n1",
        data: {
          id: expect.stringMatching(UUID),
          cells: { c1: "cite", c2: "to quote" },
          origin: ORIGIN,
        },
      },
      { context: { analytics: { surface: "custom_action", isGuide: false } } },
    )
    expect(createMany).not.toHaveBeenCalled()
    expect(analytics.trackNoteSaveRequested).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        noteCount: 1,
        destination: "notebase",
        saveSource: "custom_action",
      }),
    )
    expect(analytics.trackNoteSaveCompleted).toHaveBeenCalledExactlyOnceWith(
      expect.not.objectContaining({ failureReason: expect.anything() }),
    )
  })

  // The reader may press again after a save whose answer never came: the
  // note keeps the id of its first press, and the server tells it is there.
  it("keeps a note's id through every try, and counts a note that is there as saved", async () => {
    const { run, create, createMany } = setup()
    const cite = add("n1", { c1: "cite" })
    create.mockRejectedValueOnce(new TypeError("Failed to fetch"))

    await expect(run([cite])).resolves.toEqual([
      { ok: false, error: "connectedApps.toast.notSaved" },
    ])
    create.mockRejectedValueOnce(new ORPCError("RESOURCE_ALREADY_EXISTS", { status: 409 }))
    await expect(run([cite])).resolves.toEqual([DONE])

    const idOf = (input: unknown) => (input as { data: { id: string } }).data.id
    const [first, second] = create.mock.calls.map(([input]) => idOf(input))
    expect(first).toMatch(UUID)
    expect(second).toBe(first)

    // Another note has another id, and two triggers of one note make one row.
    await run([add("n1", { c1: "trust" }), cite, add("n1", { c1: "trust" })])
    const { rows } = createMany.mock.calls[0]![0] as { rows: Array<{ id: string }> }
    expect(rows.map((row) => row.id)).toEqual([expect.stringMatching(UUID), first])
    expect(rows[0]!.id).not.toBe(first)
  })

  // What a note may not hold is left out (args.ts), so it cannot tell two notes
  // apart either: a word's examples as a list, which differ at every answer.
  describe("a note that is saved the same", () => {
    const idOf = (input: unknown) => (input as { data: { id: string } }).data.id
    const cite = (examples: string[]) => add("n1", { c1: "cite", c2: examples })

    it("is one note for a group's save all, though its triggers were given different lists", async () => {
      const { run, create, createMany } = setup()

      await expect(
        run([cite(["She cited a study."]), cite(["He was cited for it."]), add("n1", { c1: "x" })]),
      ).resolves.toEqual([DONE, DONE, DONE])

      expect(create).not.toHaveBeenCalled()
      const { rows } = createMany.mock.calls[0]![0] as { rows: Array<{ cells: unknown }> }
      expect(rows.map((row) => row.cells)).toEqual([{ c1: "cite" }, { c1: "x" }])
    })

    it("keeps its id when the answer is made again with the word the same and its list not", async () => {
      const { run, create } = setup()

      await expect(run([cite(["She cited a study."])])).resolves.toEqual([DONE])
      // The server tells a note that is there already by its id.
      create.mockRejectedValueOnce(new ORPCError("RESOURCE_ALREADY_EXISTS", { status: 409 }))
      await expect(run([cite(["Another example, of another answer."])])).resolves.toEqual([DONE])

      const [first, second] = create.mock.calls.map(([input]) => idOf(input))
      expect(first).toMatch(UUID)
      expect(second).toBe(first)
    })

    it("is one note in whatever order the layout writes its fields", async () => {
      const { run, create } = setup()

      await run([add("n1", { c1: "cite", c2: "to quote" })])
      await run([add("n1", { c2: "to quote", c1: "cite" })])

      const [first, second] = create.mock.calls.map(([input]) => idOf(input))
      expect(second).toBe(first)
    })

    it("is another note when a field differs, in its value, its kind or its Notebase", async () => {
      const { run, create } = setup()

      for (const note of [
        add("n1", { c1: "1" }),
        add("n1", { c1: 1 }),
        add("n1", { c1: "1", c2: "one" }),
        add("n2", { c1: "1" }),
      ]) {
        await run([note])
      }

      const ids = create.mock.calls.map(([input]) => idOf(input))
      expect(new Set(ids).size).toBe(4)
    })
  })

  it("saves a group's notes in one request, and each Notebase in its own", async () => {
    const { run, create, createMany } = setup()

    await expect(
      run([add("n1", { c1: "cite" }), add("n2", { c9: "alone" }), add("n1", { c1: "trust" })]),
    ).resolves.toEqual([DONE, DONE, DONE])
    expect(createMany).toHaveBeenCalledExactlyOnceWith(
      {
        notebaseId: "n1",
        rows: [
          { id: expect.stringMatching(UUID), cells: { c1: "cite" }, origin: ORIGIN },
          { id: expect.stringMatching(UUID), cells: { c1: "trust" }, origin: ORIGIN },
        ],
      },
      expect.anything(),
    )
    expect(create).toHaveBeenCalledExactlyOnceWith(
      {
        notebaseId: "n2",
        data: { id: expect.stringMatching(UUID), cells: { c9: "alone" }, origin: ORIGIN },
      },
      expect.anything(),
    )
  })

  it("saves the presses that come while a save runs together, in the next request", async () => {
    const { run, create, createMany } = setup()
    const first = deferred<unknown>()
    create.mockReturnValueOnce(first.promise)

    const pressed = [run([add("n1", { c1: "one" })])]
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1))
    pressed.push(run([add("n1", { c1: "two" })]), run([add("n1", { c1: "three" })]))
    await Promise.resolve()
    expect(createMany).not.toHaveBeenCalled()

    first.resolve({})
    await expect(Promise.all(pressed)).resolves.toEqual([[DONE], [DONE], [DONE]])
    expect(create).toHaveBeenCalledTimes(1)
    expect(createMany).toHaveBeenCalledExactlyOnceWith(
      {
        notebaseId: "n1",
        rows: [
          { id: expect.stringMatching(UUID), cells: { c1: "two" }, origin: ORIGIN },
          { id: expect.stringMatching(UUID), cells: { c1: "three" }, origin: ORIGIN },
        ],
      },
      expect.anything(),
    )
  })

  it("saves one by one what a refused batch can still take, and says which were not", async () => {
    const { run, create, createMany, notices } = setup()
    const refused = validation()
    createMany.mockRejectedValue(refused)
    create.mockImplementation(async (input) => {
      const { data } = input as { data: { cells: { c1: string } } }
      if (data.cells.c1 === "bad") throw refused
      return {}
    })

    await expect(
      run([add("n1", { c1: "cite" }), add("n1", { c1: "bad" }), add("n1", { c1: "trust" })]),
    ).resolves.toEqual([
      DONE,
      { ok: false, error: "layoutCalls.invalidContent", refused: true },
      DONE,
    ])
    expect(create).toHaveBeenCalledTimes(3)
    expect(notices.notebaseFailed).toHaveBeenCalledExactlyOnceWith(1, refused)
    expect(analytics.trackNoteSaveCompleted).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ failureReason: expect.any(String) }),
    )
  })

  it("saves up to the plan's note limit, and leaves the rest to try again", async () => {
    const { run, create, createMany, notices } = setup()
    createMany.mockRejectedValue(noteLimit())
    create.mockResolvedValueOnce({}).mockRejectedValue(noteLimit())

    await expect(
      run([add("n1", { c1: "one" }), add("n1", { c1: "two" }), add("n1", { c1: "three" })]),
    ).resolves.toEqual([
      DONE,
      { ok: false, error: "connectedApps.toast.notSaved" },
      { ok: false, error: "connectedApps.toast.notSaved" },
    ])
    expect(notices.noteLimitReached).toHaveBeenCalledTimes(1)
    expect(notices.notebaseFailed).not.toHaveBeenCalled()
  })

  it("says the Notebase is not the reader's, without trying each note", async () => {
    const { run, create, createMany, notices } = setup()
    createMany.mockRejectedValue(notFound())

    await expect(run([add("gone", { c1: "one" }), add("gone", { c1: "two" })])).resolves.toEqual([
      { ok: false, error: "layoutCalls.notebaseMissing.title" },
      { ok: false, error: "layoutCalls.notebaseMissing.title" },
    ])
    expect(create).not.toHaveBeenCalled()
    expect(notices.notebaseMissing).toHaveBeenCalledTimes(1)
  })

  it("asks to sign in when the server no longer knows the reader", async () => {
    const { run, create, notices } = setup()
    create.mockRejectedValue(unauthorized())

    await expect(run([add("n1", { c1: "one" })])).resolves.toEqual([NOT_DONE])
    expect(notices.signInToSave).toHaveBeenCalledTimes(1)
  })

  it("keeps what was read when nothing was saved", async () => {
    const { run, create, lookup } = setup()
    create.mockRejectedValue(new Error("offline"))
    const find = call("notebase.find", { notebase: "n1", values: ["cite"] })

    await run([find])
    await expect(run([add("n1", { c1: "cite" })])).resolves.toEqual([
      { ok: false, error: "connectedApps.toast.notSaved" },
    ])
    await run([find])
    expect(lookup).toHaveBeenCalledTimes(1)
  })
})

describe("action.save", () => {
  const save = (fields: LayoutCall["args"], to?: string) =>
    call("action.save", { action: "action-1", ...fields, ...(to !== undefined && { to }) })

  it("saves as the action does, its fields by their names", async () => {
    const { run, saveNotes } = setup()

    await expect(
      run([save({ "field-word": "cite", "field-meaning": "to quote", "not-a-field": "x" })]),
    ).resolves.toEqual([DONE])
    expect(saveNotes).toHaveBeenCalledExactlyOnceWith({
      action: ACTION,
      results: [{ Word: "cite", Meaning: "to quote" }],
      rowIds: [expect.stringMatching(UUID)],
      surface: "selection_toolbar",
      origin: ORIGIN,
      quiet: true,
    })
  })

  it("saves a group's notes in one save, and one per place the layout names", async () => {
    const { run, saveNotes } = setup()
    saveNotes.mockImplementation(async (request) => ({
      outcome: "saved",
      destination: request.destination ?? "notebase",
    }))

    await expect(
      run([
        save({ "field-word": "cite" }),
        save({ "field-word": "trust" }, "anki"),
        save({ "field-word": "plane" }),
        save({ "field-word": "ideal" }, "somewhere"),
      ]),
    ).resolves.toEqual([DONE, DONE, DONE, DONE])
    expect(saveNotes.mock.calls.map(([request]) => [request.destination, request.results])).toEqual(
      [
        [undefined, [{ Word: "cite" }, { Word: "plane" }, { Word: "ideal" }]],
        ["anki", [{ Word: "trust" }]],
      ],
    )
  })

  it("gives a note the same id when its save is tried again", async () => {
    const { run, saveNotes } = setup()
    saveNotes.mockResolvedValueOnce({ outcome: "failed", destination: "notebase" })

    await run([save({ "field-word": "cite" })])
    await run([save({ "field-word": "cite" }), save({ "field-word": "trust" })])

    const [first, second] = saveNotes.mock.calls.map(([request]) => request.rowIds)
    expect(first).toEqual([expect.stringMatching(UUID)])
    expect(second).toEqual([first![0], expect.stringMatching(UUID)])
    expect(second![1]).not.toBe(first![0])
  })

  // As a Notebase's note: what is left out of the save tells no two notes apart.
  it("takes two calls that save the same for one note, in a save all and after the answer is made again", async () => {
    const { run, saveNotes } = setup()

    await expect(
      run([
        save({ "field-word": "cite", "field-meaning": ["a list"], "not-a-field": "one" }),
        save({ "field-word": "cite", "field-meaning": ["another"], "not-a-field": "two" }),
        // No place of the three: the action's own, as with none named.
        save({ "field-word": "cite" }, "somewhere"),
      ]),
    ).resolves.toEqual([DONE, DONE, DONE])
    expect(saveNotes).toHaveBeenCalledTimes(1)
    const [first] = saveNotes.mock.calls.map(([request]) => request)
    expect(first!.results).toEqual([{ Word: "cite" }])
    expect(first!.rowIds).toEqual([expect.stringMatching(UUID)])

    await run([save({ "field-word": "cite", "field-meaning": ["of the next answer"] })])
    expect(saveNotes.mock.calls[1]![0].rowIds).toEqual(first!.rowIds)

    // Saved somewhere else, it is another note.
    await run([save({ "field-word": "cite" }, "anki")])
    expect(saveNotes.mock.calls[2]![0].rowIds).not.toEqual(first!.rowIds)
  })

  it("says so when the action is gone, or none of its fields is given", async () => {
    const { run, saveNotes } = setup()

    await expect(
      run([
        call("action.save", { action: "deleted", "field-word": "cite" }),
        save({ "other-field": "cite" }),
      ]),
    ).resolves.toEqual([
      { ok: false, error: "layoutCalls.actionMissing" },
      { ok: false, error: "layoutCalls.noFields" },
    ])
    expect(saveNotes).not.toHaveBeenCalled()
  })

  // The dialog that makes the action a Notebase puts the notes in it itself.
  it("waits for the dialog a save opened, and shows the notes it saved as saved", async () => {
    const { run, saveNotes, queries, dialogClosed } = setup()
    saveNotes.mockResolvedValue({ outcome: "dialog_opened", destination: "notebase" })
    const closed = deferred<void>()
    dialogClosed.mockReturnValue(closed.promise)

    const pressed = run([save({ "field-word": "cite" }), save({ "field-word": "trust" })])
    let answered = false
    void pressed.then(() => (answered = true))
    await vi.waitFor(() => expect(dialogClosed).toHaveBeenCalledTimes(1))
    expect(answered).toBe(false)

    queries.noteSaved("the-new-notebase", saveNotes.mock.calls[0]![0].rowIds)
    closed.resolve()
    await expect(pressed).resolves.toEqual([DONE, DONE])
  })

  it("leaves the trigger as it was when the dialog closed without saving, its note's id kept", async () => {
    const { run, saveNotes } = setup()
    saveNotes.mockResolvedValue({ outcome: "dialog_opened", destination: "notebase" })

    // The reader went to sign in: the background saves the notes after that.
    await expect(run([save({ "field-word": "cite" })])).resolves.toEqual([NOT_DONE])
    await run([save({ "field-word": "cite" })])

    const [first, second] = saveNotes.mock.calls.map(([request]) => request.rowIds)
    expect(second).toEqual(first)
  })

  it("shows why an app did not take the notes, and that asking again cannot help", async () => {
    const { run, saveNotes } = setup()
    saveNotes
      .mockResolvedValueOnce({
        outcome: "failed",
        destination: "anki",
        error: { kind: "unavailable", reason: "not_running" },
      })
      .mockResolvedValueOnce({
        outcome: "failed",
        destination: "maimemo",
        error: { kind: "rejected", reason: "notepad_limit" },
      })
      .mockResolvedValueOnce({ outcome: "failed", destination: "notebase" })

    await expect(run([save({ "field-word": "cite" })])).resolves.toEqual([
      { ok: false, error: "anki: not_running" },
    ])
    await expect(run([save({ "field-word": "cite" })])).resolves.toEqual([
      { ok: false, error: "maimemo: notepad_limit", refused: true },
    ])
    await expect(run([save({ "field-word": "cite" })])).resolves.toEqual([
      { ok: false, error: "connectedApps.toast.notSaved" },
    ])
  })

  // The Notebase took some one at a time (they were there from an earlier
  // try), then refused one: the save failed, and the page knows which are in.
  it("shows the notes a failed save did put in as saved", async () => {
    const { run, saveNotes, queries } = setup()
    saveNotes.mockImplementation(async (request) => {
      queries.noteSaved("n-action", request.rowIds!.slice(0, 1))
      return { outcome: "failed", destination: "notebase" }
    })

    await expect(
      run([save({ "field-word": "cite" }), save({ "field-word": "trust" })]),
    ).resolves.toEqual([DONE, FAILED])
  })

  it("marks only the notes an app did not take", async () => {
    const { run, saveNotes } = setup()
    saveNotes.mockResolvedValue({
      outcome: "saved",
      destination: "maimemo",
      notSaved: { noteIndexes: [1], error: { kind: "rejected", reason: "unknown_word" } },
    })

    await expect(
      run([save({ "field-word": "cite" }), save({ "field-word": "qwzx" })]),
    ).resolves.toEqual([DONE, { ok: false, error: "layoutCalls.unknownWord", refused: true }])
  })
})

describe("anki.add", () => {
  const anki = (fields: LayoutCall["args"], deck = "Read Frog") =>
    call("anki.add", { deck, type: "Basic", ...fields })

  it("adds a deck's notes in one request, their text as Anki's HTML", async () => {
    const { run, saveToApp } = setup()

    await expect(
      run([
        anki({ Front: "cite", Back: "a < b\nnext" }),
        anki({ Front: "trust" }),
        anki({ Front: "alone" }, "Other"),
      ]),
    ).resolves.toEqual([DONE, DONE, DONE])
    expect(saveToApp.mock.calls.map(([payload]) => payload)).toEqual([
      {
        app: "anki",
        deckName: "Read Frog",
        modelName: "Basic",
        requiredFields: ["Front", "Back"],
        notes: [
          { fields: { Front: "cite", Back: "a &lt; b<br>next" } },
          { fields: { Front: "trust" } },
        ],
      },
      {
        app: "anki",
        deckName: "Other",
        modelName: "Basic",
        requiredFields: ["Front"],
        notes: [{ fields: { Front: "alone" } }],
      },
    ])
  })

  it("tells the reader why nothing was added, and each trigger offers another try", async () => {
    const { run, saveToApp, notices } = setup()
    const error: ConnectedAppError = { kind: "unavailable", reason: "not_running" }
    saveToApp.mockResolvedValue({ ok: false, error })

    await expect(run([anki({ Front: "cite" }), anki({ Front: "trust" })])).resolves.toEqual([
      { ok: false, error: "anki: not_running" },
      { ok: false, error: "anki: not_running" },
    ])
    expect(notices.appFailed).toHaveBeenCalledExactlyOnceWith("anki", error)
  })

  it("marks the notes Anki did not take, and says how many", async () => {
    const { run, saveToApp, notices } = setup()
    const error: ConnectedAppError = { kind: "rejected", reason: "empty_field" }
    saveToApp.mockResolvedValue({
      ok: true,
      notSaved: { noteIndexes: [0, 2], error },
    } as ConnectedAppSaveResult)

    // A blank field is not sent: these two go without the note type's first one.
    await expect(
      run([
        anki({ Front: "", Back: "to quote" }),
        anki({ Front: "trust" }),
        anki({ Front: " ", Back: "to rely on" }),
      ]),
    ).resolves.toEqual([
      { ok: false, error: "anki: empty_field", refused: true },
      DONE,
      { ok: false, error: "anki: empty_field", refused: true },
    ])
    expect(notices.appPartlySaved).toHaveBeenCalledExactlyOnceWith("anki", 2, error, [])
  })
})

describe("maimemo.add", () => {
  const word = (text: string) => call("maimemo.add", { notepad: "pad-1", word: text })

  it("sends a word two triggers hold once, and answers both", async () => {
    const { run, saveToApp } = setup()

    await expect(run([word("cite"), word("trust"), word("cite")])).resolves.toEqual([
      DONE,
      DONE,
      DONE,
    ])
    expect(saveToApp).toHaveBeenCalledExactlyOnceWith({
      app: "maimemo",
      notepadId: "pad-1",
      words: ["cite", "trust"],
    })
  })

  it("marks every trigger of a word Maimemo does not know", async () => {
    const { run, saveToApp, notices } = setup()
    const error: ConnectedAppError = { kind: "rejected", reason: "unknown_word", word: "qwzx" }
    saveToApp.mockResolvedValue({
      ok: true,
      notSaved: { noteIndexes: [1], words: ["qwzx"], error },
    } as ConnectedAppSaveResult)

    const unknown = { ok: false, error: "layoutCalls.unknownWord", refused: true }
    await expect(run([word("cite"), word("qwzx"), word("qwzx")])).resolves.toEqual([
      DONE,
      unknown,
      unknown,
    ])
    expect(notices.appPartlySaved).toHaveBeenCalledExactlyOnceWith("maimemo", 2, error, ["qwzx"])
  })

  // The notice names the words as Maimemo's answer gives them: once each, in
  // the order sent, a capital kept.
  it("names the words Maimemo did not know as its answer gives them", async () => {
    const { run, saveToApp, notices } = setup()
    const error: ConnectedAppError = { kind: "rejected", reason: "unknown_word", word: "Qwzx" }
    saveToApp.mockResolvedValue({
      ok: true,
      notSaved: { noteIndexes: [0, 2], words: ["Qwzx", "qwzx"], error },
    } as ConnectedAppSaveResult)

    const unknown = { ok: false, error: "layoutCalls.unknownWord", refused: true }
    await expect(run([word("Qwzx"), word("cite"), word("qwzx"), word("Qwzx")])).resolves.toEqual([
      unknown,
      DONE,
      unknown,
      unknown,
    ])
    expect(saveToApp).toHaveBeenCalledExactlyOnceWith({
      app: "maimemo",
      notepadId: "pad-1",
      words: ["Qwzx", "cite", "qwzx"],
    })
    expect(notices.appPartlySaved).toHaveBeenCalledExactlyOnceWith("maimemo", 3, error, [
      "Qwzx",
      "qwzx",
    ])
  })

  it("lets a failure that may pass be tried again", async () => {
    const { run, saveToApp } = setup()
    saveToApp.mockResolvedValue({
      ok: false,
      error: { kind: "unavailable", reason: "rate_limited" },
    })

    await expect(run([word("cite")])).resolves.toEqual([
      { ok: false, error: "maimemo: rate_limited" },
    ])
  })
})

describe("createLayoutCallRunner", () => {
  it("answers in the calls' order, whatever function each goes to", async () => {
    const { run, profiles } = setup()
    profiles.mockResolvedValue({ profiles: [{ lang: "en", level: "B1" }] })

    await expect(
      run([
        add("n1", { c1: "cite" }),
        call("vocab.profile", { lang: "en" }),
        call("maimemo.add", { notepad: "pad-1", word: "cite" }),
        call("no.such", {}),
        call("toString", {}),
      ]),
    ).resolves.toEqual([DONE, { ok: true, value: { level: "B1" } }, DONE, NOT_DONE, NOT_DONE])
  })

  it("shows a save whose function fails as failed, and answers the others", async () => {
    const { functions } = setup()
    const run = createLayoutCallRunner({
      ...functions,
      "anki.add": async () => {
        throw new Error("no background")
      },
      "maimemo.add": async () => [],
    })

    await expect(
      run([
        call("anki.add", { deck: "d", type: "t" }),
        add("n1", { c1: "cite" }),
        call("maimemo.add", { notepad: "pad-1", word: "cite" }),
      ]),
    ).resolves.toEqual([FAILED, DONE, FAILED])
  })

  // The background went away (the extension was updated): the trigger must
  // not fall back to "Save" as if nothing had been asked.
  it("shows a save that cannot be sent as failed, to try again", async () => {
    const { run, saveToApp, saveNotes } = setup()
    saveToApp.mockRejectedValue(new Error("Extension context invalidated."))
    saveNotes.mockRejectedValue(new Error("Extension context invalidated."))

    await expect(
      run([
        call("maimemo.add", { notepad: "pad-1", word: "cite" }),
        call("anki.add", { deck: "d", type: "t", Front: "cite" }),
        call("action.save", { action: "action-1", "field-word": "cite" }),
      ]),
    ).resolves.toEqual([FAILED, FAILED, FAILED])
  })

  it("leaves a read that fails without a value", async () => {
    const { functions } = setup()
    const run = createLayoutCallRunner({
      ...functions,
      "vocab.profile": async () => {
        throw new Error("no background")
      },
    })

    await expect(run([call("vocab.profile", { lang: "en" })])).resolves.toEqual([NOT_DONE])
  })
})
