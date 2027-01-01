import type { PageWord } from "@read-frog/definitions"
import type { SaveWordsState } from "../word-saver"
import type { Config } from "@/types/config/config"
import { ORPCError } from "@orpc/client"
import { createStore } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { toastManager } from "@/components/ui/base-ui/toast"
import { trackFeatureUsed } from "@/utils/analytics"
import { configAtom } from "@/utils/atoms/config"
import { storageAdapter } from "@/utils/atoms/storage-adapter"
import { authClient } from "@/utils/auth/auth-client"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { streamBackgroundStructuredObject } from "@/utils/content-script/background-stream-client"
import { StreamPortError } from "@/utils/content-script/port-streaming"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { layoutQueries, notebaseFindQuery } from "@/utils/layout-calls/queries"
import { sendMessage } from "@/utils/message"
import { orpcClient } from "@/utils/orpc/client"
import { WordSaver } from "../word-saver"

// The setup's stand-in, but with a prompt that has the word in it.
vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string) =>
      key.endsWith("dictionary.prompt")
        ? "{{selection}} | {{paragraphs}} | {{webTitle}} | {{webUrl}}"
        : key,
  },
  getUiLocale: () => "en",
}))
vi.mock("@/utils/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/analytics")>()),
  trackFeatureUsed: vi.fn<(...args: any[]) => any>(),
}))
vi.mock("@/utils/auth/auth-client", () => ({
  authClient: { getSession: vi.fn<() => Promise<unknown>>() },
}))
vi.mock("@/utils/message", () => ({ sendMessage: vi.fn<(...args: any[]) => Promise<unknown>>() }))
vi.mock("@/utils/content-script/background-stream-client", () => ({
  streamBackgroundStructuredObject: vi.fn<(...args: any[]) => Promise<unknown>>(),
}))
vi.mock("@/utils/orpc/client", async () => {
  const { LAYOUT_QUERY_ORPC } = await import("@/utils/layout-calls/__tests__/query-keys")
  const key = { key: () => ["key"] }
  return {
    orpc: { ...LAYOUT_QUERY_ORPC, notebase: { list: key }, srs: { scheduleStatusStats: key } },
    orpcClient: {
      billing: { status: vi.fn<() => Promise<unknown>>() },
      notebase: {
        list: vi.fn<() => Promise<unknown>>(),
        getSchema: vi.fn<(input: any) => Promise<unknown>>(),
        create: vi.fn<(...args: any[]) => Promise<unknown>>(),
      },
      notebaseRow: { create: vi.fn<(...args: any[]) => Promise<unknown>>() },
    },
  }
})

const ACCOUNT = { id: "reader", name: "Reader", email: "reader@example.com", image: null }
const DICTIONARY = getBuiltInDictionaryAction(DEFAULT_CONFIG.selectionToolbar)
const fieldNames = DICTIONARY.outputSchema.map(({ name }) => name)

interface Note {
  notebaseId: string
  cells: Record<string, unknown>
  origin: unknown
}

/** What the API and the AI hold and do; a test changes it. */
let server: {
  limit: number
  notes: Map<string, Note>
  notebases: Map<string, { name: string; columns: Array<{ id: string; name: string }> }>
  /** Called with a word before its answer, and before its note is written. */
  onLookUp: (text: string) => void | Promise<void>
  onSave: (id: string) => void
}
let lookedUp: string[]
let prompts: string[]
let store: ReturnType<typeof createStore>

const settle = async () => await new Promise((resolve) => setTimeout(resolve))
const apiError = (code: string, status: number) => new ORPCError(code, { status })
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const word = (n: number, text = `word${n}`): PageWord => ({
  id: id(n),
  text,
  sentence: `This is ${text}.`,
  origin: { url: `https://readfrog.app/zh/kaoyan/2010#p${n}`, title: "2010 英语二" },
})
const words = (count: number) => Array.from({ length: count }, (_, n) => word(n + 1))

const linkedNotebase = () =>
  getBuiltInDictionaryAction(store.get(configAtom).selectionToolbar).notebaseConnection

function writeNote(noteId: string, note: Note) {
  server.onSave(noteId)
  if (server.notes.has(noteId)) throw apiError("RESOURCE_ALREADY_EXISTS", 409)
  if (server.notes.size >= server.limit) throw apiError("NOTE_LIMIT_EXCEEDED", 403)
  server.notes.set(noteId, note)
}

/** Saves, and has every state the page is told. */
async function save(saver: WordSaver, list: PageWord[]) {
  const states: SaveWordsState[] = []
  await saver.save(list, (state) => states.push(state))
  return { states, last: states.at(-1)! }
}

function setDictionary(patch: object) {
  const config = structuredClone<Config>(store.get(configAtom))
  Object.assign(config.selectionToolbar.builtInActions.dictionary, patch)
  store.set(configAtom, config)
}

beforeEach(() => {
  fakeBrowser.reset()
  lookedUp = []
  prompts = []
  server = {
    limit: 1000,
    notes: new Map(),
    notebases: new Map(),
    onLookUp: () => {},
    onSave: () => {},
  }
  store = createStore()
  store.set(configAtom, structuredClone(DEFAULT_CONFIG))
  vi.spyOn(toastManager, "add").mockReturnValue("toast")
  vi.mocked(trackFeatureUsed).mockClear()
  vi.mocked(authClient.getSession).mockResolvedValue({ data: { user: ACCOUNT }, error: null })
  vi.mocked(sendMessage).mockReset().mockResolvedValue(undefined)
  vi.mocked(streamBackgroundStructuredObject)
    .mockReset()
    .mockImplementation((async ({ prompt }: { prompt: string }) => {
      prompts.push(prompt)
      const [text] = prompt.split(" | ") as [string]
      lookedUp.push(text)
      await server.onLookUp(text)
      return {
        output: Object.fromEntries(fieldNames.map((name) => [name, `${name} of ${text}`])),
        thinking: { status: "complete", text: "" },
      }
    }) as never)
  vi.mocked(orpcClient.billing.status).mockImplementation((async () => ({
    unlimitedNotebaseNotes: false,
    notebaseNoteLimit: server.limit,
    notebaseNoteCount: server.notes.size,
  })) as never)
  vi.mocked(orpcClient.notebase.list).mockImplementation((async () =>
    [...server.notebases].map(([notebaseId, { name }]) => ({ id: notebaseId, name }))) as never)
  vi.mocked(orpcClient.notebase.getSchema).mockImplementation((async ({ id: of }: any) => {
    const notebase = server.notebases.get(of)
    if (!notebase) throw apiError("NOTEBASE_NOT_FOUND", 404)
    return {
      id: of,
      name: notebase.name,
      notebaseColumns: notebase.columns.map((column, position) => ({
        ...column,
        position,
        isPrimary: position === 0,
        config: { type: "string" },
      })),
    }
  }) as never)
  vi.mocked(orpcClient.notebase.create)
    .mockReset()
    .mockImplementation((async ({ id: of, name, options }: any) => {
      // Long enough for the other words in hand to come here too.
      await settle()
      const { id: noteId, cells, origin } = options.initialRow
      writeNote(noteId, { notebaseId: of, cells, origin })
      server.notebases.set(of, { name, columns: options.initialColumns })
    }) as never)
  vi.mocked(orpcClient.notebaseRow.create)
    .mockReset()
    .mockImplementation((async ({ notebaseId, data }: any) => {
      if (!server.notebases.has(notebaseId)) throw apiError("NOTEBASE_NOT_FOUND", 404)
      writeNote(data.id, { notebaseId, cells: data.cells, origin: data.origin })
    }) as never)
})

describe("saving words to the Notebase", () => {
  it("makes one Notebase for them all, links it, and gives each note the word's id and place", async () => {
    // Whether the Dictionary is on is about the toolbar, not about this.
    setDictionary({ enabled: false })
    const { states, last } = await save(new WordSaver(store), words(5))

    expect(server.notebases.size).toBe(1)
    const [notebaseId, notebase] = [...server.notebases][0]!
    expect(linkedNotebase()?.notebaseId).toBe(notebaseId)
    expect([...server.notes.keys()].toSorted()).toEqual(words(5).map((each) => each.id))
    const note = server.notes.get(id(2))!
    expect(note.notebaseId).toBe(notebaseId)
    expect(Object.values(note.cells)).toEqual(fieldNames.map((name) => `${name} of word2`))
    expect(note.origin).toEqual({
      kind: "webpage",
      url: "https://readfrog.app/zh/kaoyan/2010#p2",
      title: "2010 英语二",
    })

    expect(prompts[1]).toBe(
      "word2 | This is word2. | 2010 英语二 | https://readfrog.app/zh/kaoyan/2010#p2",
    )

    expect(states[0]).toEqual({ status: "saving", saved: [], failed: [] })
    expect(states.map(({ saved }) => saved.length)).toEqual([0, 1, 2, 3, 4, 5, 5])
    expect(last).toEqual({
      status: "done",
      saved: expect.any(Array),
      failed: [],
      place: { app: "notebase", name: notebase.name },
    })
    expect(toastManager.add).not.toHaveBeenCalled()
  })

  it("makes one Notebase for words saved one press after another, too", async () => {
    const saver = new WordSaver(store)
    const results = await Promise.all(words(4).map((each) => save(saver, [each])))
    expect(results.map(({ last }) => last.status)).toEqual(["done", "done", "done", "done"])
    expect(server.notebases.size).toBe(1)
    expect(server.notes.size).toBe(4)
  })

  it("uses the linked Notebase, and makes a new one where that is gone or another account's", async () => {
    const saver = new WordSaver(store)
    await save(saver, [word(1)])
    const first = linkedNotebase()!.notebaseId
    const { states } = await save(saver, [word(2)])
    expect(linkedNotebase()!.notebaseId).toBe(first)
    // Known before the first word is looked up.
    expect(states[1]).toMatchObject({ saved: [], place: { app: "notebase" } })

    server.notebases.delete(first)
    await save(saver, [word(3), word(4)])
    const second = linkedNotebase()!.notebaseId
    expect(second).not.toBe(first)
    expect([...server.notebases.keys()]).toEqual([second])

    server.notebases.clear()
    setDictionary({
      notebaseConnection: {
        ...linkedNotebase()!,
        connectedAccount: { ...ACCOUNT, id: "someone else" },
      },
    })
    await save(saver, [word(5)])
    expect(linkedNotebase()).toMatchObject({ connectedAccount: { id: ACCOUNT.id } })
    expect(linkedNotebase()!.notebaseId).not.toBe(second)
  })

  it("looks up no more than three words at once, over all requests", async () => {
    let inHand = 0
    let most = 0
    server.onLookUp = async () => {
      most = Math.max(most, ++inHand)
      await settle()
      inHand--
    }
    const saver = new WordSaver(store)
    await Promise.all([save(saver, words(6)), save(saver, [word(7)]), save(saver, [word(8)])])
    expect(most).toBe(3)
    expect(server.notes.size).toBe(8)
    // A press during a long list does not wait for its end.
    expect(lookedUp.indexOf("word8")).toBeLessThan(7)
  })

  it("goes on after a word that fails, and saves the kept answer when only the saving failed", async () => {
    const saver = new WordSaver(store)
    server.onLookUp = (text) => {
      if (text === "word1") throw new TypeError("Failed to fetch")
    }
    server.onSave = (noteId) => {
      if (noteId === id(3)) throw new TypeError("Failed to fetch")
    }
    const { last } = await save(saver, words(4))
    expect(last).toMatchObject({ status: "done", failed: expect.any(Array) })
    expect(last.failed.toSorted()).toEqual([id(1), id(3)])
    expect(last.saved.toSorted()).toEqual([id(2), id(4)])

    lookedUp = []
    server.onLookUp = () => {}
    server.onSave = () => {}
    const again = await save(saver, [word(1), word(3)])
    expect(again.last.saved.toSorted()).toEqual([id(1), id(3)])
    expect(lookedUp).toEqual(["word1"])
    expect(server.notes.size).toBe(4)
  })

  it("asks for another answer once the word would be looked up another way", async () => {
    const saver = new WordSaver(store)
    server.onSave = () => {
      throw new TypeError("Failed to fetch")
    }
    await save(saver, [word(1)])
    server.onSave = () => {}
    const { language } = store.get(configAtom)
    store.set(configAtom, {
      ...structuredClone<Config>(store.get(configAtom)),
      language: { ...language, targetCode: language.targetCode === "ja" ? "ko" : "ja" },
    })
    await save(saver, [word(1)])
    expect(lookedUp).toEqual(["word1", "word1"])
  })

  it("makes no second Notebase where the answer to the first got lost, or its link", async () => {
    const create = vi.mocked(orpcClient.notebase.create).getMockImplementation()!
    vi.mocked(orpcClient.notebase.create).mockImplementationOnce((async (...args: any[]) => {
      await (create as (...args: any[]) => Promise<unknown>)(...args)
      throw new TypeError("Failed to fetch")
    }) as never)
    const saver = new WordSaver(store)
    const { last } = await save(saver, words(3))
    expect([last.failed.length, last.saved.length]).toEqual([1, 2])
    expect((await save(saver, words(3))).last.saved).toHaveLength(3)
    expect(server.notebases.size).toBe(1)
    expect(linkedNotebase()!.notebaseId).toBe([...server.notebases.keys()][0])
    expect(server.notes.size).toBe(3)

    server.notebases.clear()
    server.notes.clear()
    setDictionary({ notebaseConnection: undefined })
    const write = vi.spyOn(storageAdapter, "set").mockRejectedValue(new Error("No space"))
    await save(new WordSaver(store), words(3))
    write.mockRestore()
    expect((await save(new WordSaver(store), words(3))).last.saved).toHaveLength(3)
    expect(server.notebases.size).toBe(1)
  })

  it("asks for another answer where the Notebase refused what the first one holds", async () => {
    const saver = new WordSaver(store)
    server.onSave = () => {
      throw apiError("CELL_VALIDATION_FAILED", 422)
    }
    expect((await save(saver, [word(1)])).last.failed).toEqual([id(1)])
    server.onSave = () => {}
    await save(saver, [word(1)])
    expect(lookedUp).toEqual(["word1", "word1"])
  })

  it("takes a note that is there already for saved", async () => {
    await save(new WordSaver(store), words(2))
    const { last } = await save(new WordSaver(store), words(2))
    expect(last).toMatchObject({ status: "done", failed: [] })
    expect(last.saved.toSorted()).toEqual([id(1), id(2)])
    expect(server.notes.size).toBe(2)
  })

  // A card's layout may look the same Notebase up ("saved before?"), and
  // keeps what it read for a while.
  it("has the page's cards read the Notebase again, whether a word made it or went into it", async () => {
    const read = vi.fn<() => Promise<string>>(async () => "read")
    const saver = new WordSaver(store)
    // Ids of this test's own: the page remembers the ones it saved.
    const [first, second] = [word(101), word(102)]

    await save(saver, [first])
    const notebaseId = linkedNotebase()!.notebaseId
    const readAgain = () =>
      layoutQueries.client.query({
        ...notebaseFindQuery("reader", { notebaseId, values: ["words"] }),
        queryFn: read,
      })
    expect(layoutQueries.isSaved(first.id)).toBe(true)
    await readAgain()

    await save(saver, [second])
    await readAgain()
    expect(read).toHaveBeenCalledTimes(2)
    expect(layoutQueries.isSaved(second.id)).toBe(true)

    // There already, from a save whose answer got lost: as good as saved.
    await save(new WordSaver(store), [second])
    await readAgain()
    expect(read).toHaveBeenCalledTimes(3)
  })
})

describe("what stops every word", () => {
  it("is no room for notes: what fits is saved, and nothing looked up beyond it", async () => {
    server.limit = 3
    const saver = new WordSaver(store)
    const [first, second] = await Promise.all([save(saver, words(5)), save(saver, [word(6)])])
    expect(first.last.status).toBe("noteLimit")
    expect(first.last.saved).toHaveLength(3)
    expect(first.last.failed).toEqual([])
    expect(second.last).toMatchObject({ status: "noteLimit", saved: [] })
    expect(lookedUp).toHaveLength(3)
    expect(toastManager.add).not.toHaveBeenCalled()
  })

  // The note limit is about new notes: one that is in needs no room.
  it("takes the words that are in for saved, though there is no room left for more", async () => {
    server.limit = 2
    const write = vi.mocked(orpcClient.notebaseRow.create).getMockImplementation()!
    vi.mocked(orpcClient.notebaseRow.create).mockImplementationOnce((async (...args: any[]) => {
      await (write as (...args: any[]) => Promise<unknown>)(...args)
      throw new TypeError("Failed to fetch")
    }) as never)
    const saver = new WordSaver(store)
    const first = await save(saver, words(2))
    expect([first.last.saved.length, first.last.failed.length]).toEqual([1, 1])
    expect(server.notes.size).toBe(2)

    const again = await save(saver, [...words(2), word(3)])
    // Both are in. The third is new: for it there is no room, and it is not looked up.
    expect(again.last.status).toBe("noteLimit")
    expect(again.last.saved.toSorted()).toEqual([id(1), id(2)])
    expect(again.last.failed).toEqual([])
    expect(lookedUp).toEqual(["word1", "word2"])
    expect(server.notes.size).toBe(2)
  })

  it("goes on where the limit went up, or a word gave its room back", async () => {
    server.limit = 2
    server.onLookUp = (text) => {
      if (text === "word1") throw new TypeError("Failed to fetch")
    }
    const { last } = await save(new WordSaver(store), words(3))
    expect(last).toMatchObject({ status: "done", failed: [id(1)] })
    expect(last.saved.toSorted()).toEqual([id(2), id(3)])
  })

  it("is not being signed in, which costs nothing to find out", async () => {
    vi.mocked(authClient.getSession).mockResolvedValue({ data: null, error: null })
    const { last } = await save(new WordSaver(store), words(2))
    expect(last).toEqual({ status: "signIn", saved: [], failed: [] })
    expect(lookedUp).toEqual([])
    expect(toastManager.add).not.toHaveBeenCalled()
  })

  it("is the quota used up half-way: no word begins after it, and those in hand end", async () => {
    server.onLookUp = async (text) => {
      if (text === "word2") {
        throw new StreamPortError({ message: "Used up", reason: "quota_exceeded" })
      }
      await settle()
    }
    const { last } = await save(new WordSaver(store), words(6))
    expect(last.status).toBe("quota")
    expect(last.saved.toSorted()).toEqual([id(1), id(3)])
    // It did not fail on its own.
    expect(last.failed).toEqual([])
    expect(lookedUp).toEqual(["word1", "word2", "word3"])
    expect(toastManager.add).not.toHaveBeenCalled()
  })

  it("is a refused key: one toast, with the button to the provider", async () => {
    server.onLookUp = () => {
      throw new StreamPortError({ message: "Invalid API key", reason: "provider_auth" })
    }
    const { last } = await save(new WordSaver(store), words(5))
    expect(last).toMatchObject({ status: "blocked", saved: [], failed: [] })
    expect(toastManager.add).toHaveBeenCalledOnce()
    const { description, actionProps } = vi.mocked(toastManager.add).mock.calls[0]![0]
    expect(description).toBe("Invalid API key")
    ;(actionProps!.onClick as () => void)()
    expect(sendMessage).toHaveBeenCalledWith("openOptionsPage", {
      route: expect.stringContaining("/api-providers?"),
    })
  })

  it("is an extension updated under the page, which only a reload of the page mends", async () => {
    vi.mocked(authClient.getSession).mockRejectedValue(new Error("Extension context invalidated."))
    const { last } = await save(new WordSaver(store), words(1))
    expect(last.status).toBe("blocked")
    expect(vi.mocked(toastManager.add).mock.calls.map(([{ description }]) => description)).toEqual([
      "translation.extensionContextInvalidated",
    ])
  })

  it("is a provider that is gone, or fields all left out, before anything is paid for", async () => {
    setDictionary({ providerId: "deleted" })
    expect((await save(new WordSaver(store), [word(1)])).last.status).toBe("blocked")

    store.set(configAtom, structuredClone(DEFAULT_CONFIG))
    await save(new WordSaver(store), [word(1)])
    setDictionary({ notebaseConnection: { ...linkedNotebase()!, mappings: [] } })
    expect((await save(new WordSaver(store), [word(2)])).last.status).toBe("blocked")
    expect(lookedUp).toEqual(["word1"])
    expect(toastManager.add).toHaveBeenCalledTimes(2)
  })
})

describe("saving words to Anki", () => {
  const useAnki = () => {
    const config = structuredClone<Config>(store.get(configAtom))
    config.connectedApps.anki.connected = true
    store.set(configAtom, config)
    setDictionary({
      saveDestination: "anki",
      anki: {
        enabled: true,
        deckName: "考研",
        modelName: "Read Frog",
        mappings: [{ fieldId: DICTIONARY.outputSchema[0]!.id, ankiField: "Front" }],
      },
    })
  }

  it("needs no account, asks Anki first, and names the deck", async () => {
    useAnki()
    vi.mocked(authClient.getSession).mockResolvedValue({ data: null, error: null })
    const sent: number[] = []
    vi.mocked(sendMessage).mockImplementation((async (type: string, { payload }: any = {}) => {
      if (type !== "saveToConnectedApp") return undefined
      sent.push(payload.notes.length)
      return { ok: true, saved: payload.notes.length, duplicates: 0 }
    }) as never)
    const { last } = await save(new WordSaver(store), words(2))
    expect(last).toMatchObject({ status: "done", place: { app: "anki", name: "考研" } })
    expect(last.saved).toHaveLength(2)
    expect(sent).toEqual([0, 1, 1])
    expect(orpcClient.billing.status).not.toHaveBeenCalled()
  })

  it("stops where Anki isn't running, with the button to its settings only", async () => {
    useAnki()
    vi.mocked(sendMessage).mockImplementation((async (type: string) =>
      type === "saveToConnectedApp"
        ? { ok: false, error: { kind: "unavailable", reason: "not_running" } }
        : undefined) as never)
    const { last } = await save(new WordSaver(store), words(2))
    expect(last).toEqual({ status: "blocked", saved: [], failed: [] })
    expect(lookedUp).toEqual([])
    expect(toastManager.add).toHaveBeenCalledOnce()
    const [toast] = vi.mocked(toastManager.add).mock.calls[0]!
    expect(toast.data).toBeUndefined()
    expect(toast.actionProps).toBeDefined()
  })
})

describe("saving words to Maimemo", () => {
  /** When each call was made. A minute takes 40, as Maimemo does. */
  let calls: number[]
  let takesAny: boolean

  beforeEach(() => {
    vi.useFakeTimers()
    calls = []
    takesAny = true
    setDictionary({
      saveDestination: "maimemo",
      maimemo: { enabled: true, notepadId: "np", notepadTitle: "考研" },
    })
    const refused = {
      ok: false,
      error: { kind: "unavailable", reason: "rate_limited", status: 429 },
    }
    const call = (count: number) => {
      const recent = calls.filter((at) => Date.now() - at < 60_000).length
      calls.push(...Array.from({ length: count }, () => Date.now()))
      return takesAny && recent + count <= 40
    }
    vi.mocked(sendMessage).mockImplementation((async (type: string) => {
      if (type === "listMaimemoNotepads") {
        return call(1) ? { ok: true, notepads: [{ id: "np", title: "考研" }] } : refused
      }
      if (type !== "saveToConnectedApp") return undefined
      return call(3) ? { ok: true, saved: 1, duplicates: 0 } : refused
    }) as never)
  })
  afterEach(() => vi.useRealTimers())

  it("waits when that was too many calls for a minute, and saves the rest after it", async () => {
    const saving = save(new WordSaver(store), words(30))
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    const { last } = await saving
    expect(last).toMatchObject({ status: "done", failed: [] })
    expect(last.saved).toHaveLength(30)
    // What had to wait was not paid for twice.
    expect(lookedUp).toHaveLength(30)
    expect(calls.at(-1)! - calls[0]!).toBeGreaterThan(60_000)
  })

  it("ends where a minute doesn't help, before the other words are paid for", async () => {
    server.onLookUp = () => {
      takesAny = false
    }
    const saving = save(new WordSaver(store), words(10))
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    const { last } = await saving
    expect(last).toMatchObject({ status: "blocked", saved: [], failed: [] })
    expect(lookedUp).toHaveLength(3)
    expect(toastManager.add).toHaveBeenCalledOnce()
  })
})

it("counts each look-up once and each request's save once, on the website", async () => {
  server.onLookUp = (text) => {
    if (text === "word1") throw new TypeError("Failed to fetch")
  }
  await save(new WordSaver(store), words(3))
  const events = vi.mocked(trackFeatureUsed).mock.calls.map(([event]) => event)
  expect(new Set(events.map(({ surface }) => surface))).toEqual(new Set(["website"]))
  expect(
    events.filter(({ feature }) => feature === "custom_ai_action").map(({ outcome }) => outcome),
  ).toEqual(["failure", "success", "success"])
  expect(events.filter(({ feature }) => feature === "note_save")).toEqual([
    expect.objectContaining({ action_id: "save_requested", note_count: 3 }),
    expect.objectContaining({
      action_id: "save_completed",
      note_count: 2,
      path: "create_notebase",
      outcome: "success",
    }),
  ])
})
