import type { ConnectedAppSaveResult } from "../types"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { saveResultsToConnectedApp } from "../save"

const sendMessage = vi.hoisted(() =>
  vi.fn<(type: string, data: { payload: unknown }) => Promise<ConnectedAppSaveResult>>(),
)
vi.mock("@/utils/message", () => ({ sendMessage }))

const ACTION: SelectionToolbarCustomAction = {
  id: "action-1",
  name: "Words",
  enabled: true,
  icon: "tabler:book",
  providerId: "provider",
  systemPrompt: "",
  prompt: "",
  outputSchema: [{ id: "field-word", name: "Word", type: "string", description: "" }],
  maimemo: {
    enabled: true,
    notepadId: "pad-1",
    notepadTitle: "Read Frog",
    wordFieldId: "field-word",
  },
}
const CONNECTED = { anki: false, maimemo: true }
const UNKNOWN = { kind: "rejected", reason: "unknown_word", word: "qwzx" } as const

function save(results: Array<Record<string, unknown>>) {
  return saveResultsToConnectedApp({
    action: ACTION,
    app: "maimemo",
    connected: CONNECTED,
    results,
  })
}

beforeEach(() => {
  sendMessage.mockReset()
})

describe("saveResultsToConnectedApp, to Maimemo", () => {
  it("says which results hold a word Maimemo left out, though it answers by word", async () => {
    sendMessage.mockResolvedValue({
      ok: true,
      saved: 1,
      duplicates: 0,
      notepadTitle: "Read Frog",
      // By place among the words sent: ["qwzx", "cite"].
      notSaved: { noteIndexes: [0], words: ["qwzx"], error: UNKNOWN },
    })

    await expect(
      save([
        { Word: "qwzx" },
        { Word: "cite" },
        { Word: "" },
        { Word: " qwzx " },
        { Word: "cite" },
      ]),
    ).resolves.toEqual({
      ok: true,
      saved: 1,
      duplicates: 0,
      notepadTitle: "Read Frog",
      // The words are Maimemo's to name: handed on as they came.
      notSaved: { noteIndexes: [0, 3], words: ["qwzx"], error: UNKNOWN },
    })
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith("saveToConnectedApp", {
      payload: { app: "maimemo", notepadId: "pad-1", words: ["qwzx", "cite"] },
    })
  })

  it("lists the results of several words left out in the results' own order", async () => {
    sendMessage.mockResolvedValue({
      ok: true,
      saved: 0,
      duplicates: 1,
      // By place among the words sent: ["qwzx", "cite", "trust"].
      notSaved: { noteIndexes: [0, 1], words: ["qwzx", "cite"], error: UNKNOWN },
    })

    const saved = await save([
      { Word: "qwzx" },
      { Word: "cite" },
      {},
      { Word: "trust" },
      { Word: "qwzx" },
      { Word: "cite" },
    ])
    expect(saved).toMatchObject({
      notSaved: { noteIndexes: [0, 1, 4, 5], words: ["qwzx", "cite"], error: UNKNOWN },
    })
  })

  it("hands on a save that took every word as it is", async () => {
    const saved: ConnectedAppSaveResult = { ok: true, saved: 2, duplicates: 0 }
    sendMessage.mockResolvedValue(saved)

    await expect(save([{ Word: "cite" }, { Word: "trust" }])).resolves.toBe(saved)
  })

  it("does not ask Maimemo when no result holds a word", async () => {
    await expect(save([{ Word: "" }, {}])).resolves.toEqual({
      ok: false,
      error: { kind: "rejected", reason: "empty_field", fieldName: "Word" },
    })
    expect(sendMessage).not.toHaveBeenCalled()
  })
})

describe("saveResultsToConnectedApp, to Anki", () => {
  // A note is a result, so Anki's answer is by place in the results already.
  it("hands on what Anki did not take as Anki said it", async () => {
    const saved: ConnectedAppSaveResult = {
      ok: true,
      saved: 1,
      duplicates: 1,
      createdModelName: "Words",
      notSaved: { noteIndexes: [1, 3], error: { kind: "rejected", reason: "empty_field" } },
    }
    sendMessage.mockResolvedValue(saved)

    await expect(
      saveResultsToConnectedApp({
        action: {
          ...ACTION,
          anki: {
            enabled: true,
            deckName: "Read Frog",
            modelName: "Words",
            mappings: [{ fieldId: "field-word", ankiField: "Front" }],
          },
        },
        app: "anki",
        connected: { anki: true, maimemo: false },
        results: [{ Word: "cite" }, { Word: "" }, { Word: "cite" }, {}],
      }),
    ).resolves.toEqual(saved)
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith("saveToConnectedApp", {
      payload: expect.objectContaining({
        app: "anki",
        notes: [
          { fields: { Front: "cite" } },
          { fields: { Front: "" } },
          { fields: { Front: "cite" } },
          { fields: { Front: "" } },
        ],
      }),
    })
  })
})
