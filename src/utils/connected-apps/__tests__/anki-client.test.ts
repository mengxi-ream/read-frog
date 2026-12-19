import { describe, expect, it, vi } from "vitest"
import { probeAnki, saveAnkiNotes } from "../anki/client"
import { buildDefaultAnkiCardTemplate } from "../anki/note-type"
import { ConnectedAppRequestError } from "../types"

const URL = "http://127.0.0.1:8765"

type Handler = (body: Record<string, any>) => unknown

// Not `new Response(…)`: the test setup's TextEncoder does not write UTF-8,
// so a body with "·" in it would come back changed.
function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
}

/** A fake AnkiConnect: answers each action with what `handlers` give, recording every request. */
function fakeAnki(handlers: Record<string, Handler>) {
  const requests: Array<{ url: string; init: RequestInit; body: Record<string, any> }> = []
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const body = JSON.parse(init?.body as string)
    requests.push({ url: url as string, init: init!, body })
    const handler = handlers[body.action]
    const answer = handler ? handler(body) : { result: null, error: `unsupported action` }
    return jsonResponse(answer)
  })
  return { fetch, requests, actions: () => requests.map((request) => request.body.action) }
}

async function caught(promise: Promise<unknown>) {
  try {
    await promise
  } catch (error) {
    if (error instanceof ConnectedAppRequestError) return error.error
    throw error
  }
  throw new Error("expected a ConnectedAppRequestError")
}

const payload = {
  app: "anki" as const,
  deckName: "Read Frog",
  modelName: "Read Frog · Dictionary",
  createModelFields: ["Term", "Definition", "Source"],
  requiredFields: ["Term", "Definition", "Source"],
  notes: [{ fields: { Term: "serendipity", Definition: "luck", Source: "" } }],
}

describe("anki adapter", () => {
  it("makes the deck and the note type it lacks, then adds the note, with the exact requests", async () => {
    const anki = fakeAnki({
      deckNames: () => ({ result: ["Default"], error: null }),
      createDeck: () => ({ result: 1, error: null }),
      modelNames: () => ({ result: ["Basic"], error: null }),
      createModel: () => ({ result: {}, error: null }),
      addNote: () => ({ result: 1700000000000, error: null }),
    })

    const result = await saveAnkiNotes({ fetch: anki.fetch }, { url: URL, key: "k" }, payload)

    expect(result).toEqual({
      ok: true,
      saved: 1,
      duplicates: 0,
      createdModelName: "Read Frog · Dictionary",
    })
    expect(anki.requests.map((request) => request.body)).toEqual([
      { action: "deckNames", version: 6, key: "k" },
      { action: "createDeck", version: 6, params: { deck: "Read Frog" }, key: "k" },
      { action: "modelNames", version: 6, key: "k" },
      {
        action: "createModel",
        version: 6,
        params: {
          modelName: "Read Frog · Dictionary",
          inOrderFields: ["Term", "Definition", "Source"],
          ...buildDefaultAnkiCardTemplate(["Term", "Definition", "Source"]),
        },
        key: "k",
      },
      {
        action: "addNote",
        version: 6,
        params: {
          note: {
            deckName: "Read Frog",
            modelName: "Read Frog · Dictionary",
            fields: { Term: "serendipity", Definition: "luck", Source: "" },
            options: { allowDuplicate: false, duplicateScope: "deck" },
          },
        },
        key: "k",
      },
    ])
    for (const request of anki.requests) {
      expect(request.url).toBe(URL)
      expect(request.init.method).toBe("POST")
      expect(request.init.credentials).toBe("omit")
    }
  })

  it("uses a note type that exists as it is, and sends no key when there is none", async () => {
    const anki = fakeAnki({
      deckNames: () => ({ result: ["Read Frog"], error: null }),
      modelNames: () => ({ result: ["Read Frog · Dictionary"], error: null }),
      modelFieldNames: () => ({ result: ["Term", "Definition", "Source"], error: null }),
      addNote: () => ({ result: 1, error: null }),
    })

    await saveAnkiNotes({ fetch: anki.fetch }, { url: URL }, payload)

    expect(anki.actions()).toEqual(["deckNames", "modelNames", "modelFieldNames", "addNote"])
    expect(anki.requests[2]!.body).toEqual({
      action: "modelFieldNames",
      version: 6,
      params: { modelName: "Read Frog · Dictionary" },
    })
  })

  it("counts a duplicate apart from a note it added", async () => {
    const anki = fakeAnki({
      deckNames: () => ({ result: ["Read Frog"], error: null }),
      modelNames: () => ({ result: ["Read Frog · Dictionary"], error: null }),
      modelFieldNames: () => ({ result: ["Term", "Definition", "Source"], error: null }),
      addNote: (body) =>
        body.params.note.fields.Term === "again"
          ? { result: null, error: "cannot create note because it is a duplicate" }
          : { result: 1, error: null },
    })

    const result = await saveAnkiNotes(
      { fetch: anki.fetch },
      { url: URL },
      {
        ...payload,
        notes: [{ fields: { Term: "again" } }, { fields: { Term: "new" } }],
      },
    )

    expect(result).toEqual({ ok: true, saved: 1, duplicates: 1 })
  })

  it("is unavailable when Anki is not running", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError("Failed to fetch")
    })

    expect(await caught(saveAnkiNotes({ fetch }, { url: URL }, payload))).toMatchObject({
      kind: "unavailable",
      reason: "not_running",
    })
  })

  it("is unavailable when Anki does not answer in time", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal!.reason))
        }),
    )

    expect(
      await caught(saveAnkiNotes({ fetch, timeoutMs: 5 }, { url: URL }, payload)),
    ).toMatchObject({ kind: "unavailable", reason: "timeout" })
  })

  it("is unavailable when something other than AnkiConnect answers", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        ({
          ok: false,
          status: 404,
          json: async () => {
            throw new SyntaxError("not JSON")
          },
        }) as unknown as Response,
    )

    expect(await caught(saveAnkiNotes({ fetch }, { url: URL }, payload))).toMatchObject({
      kind: "unavailable",
    })
  })

  it("needs setup for a wrong key", async () => {
    const anki = fakeAnki({
      deckNames: () => ({ result: null, error: "valid api key must be provided" }),
    })

    expect(await caught(saveAnkiNotes({ fetch: anki.fetch }, { url: URL }, payload))).toMatchObject(
      { kind: "needs_setup", reason: "bad_key" },
    )
  })

  it("needs setup when a note type of the reader's own is gone", async () => {
    const anki = fakeAnki({
      deckNames: () => ({ result: ["Read Frog"], error: null }),
      modelNames: () => ({ result: ["Basic"], error: null }),
    })
    const { createModelFields: _created, ...ownModel } = payload

    expect(
      await caught(
        saveAnkiNotes({ fetch: anki.fetch }, { url: URL }, { ...ownModel, modelName: "Mine" }),
      ),
    ).toEqual({ kind: "needs_setup", reason: "model_missing", modelName: "Mine" })
    expect(anki.actions()).not.toContain("addNote")
  })

  it("needs setup, naming the field, when the note type lacks one the note fills", async () => {
    const anki = fakeAnki({
      deckNames: () => ({ result: ["Read Frog"], error: null }),
      modelNames: () => ({ result: ["Read Frog · Dictionary"], error: null }),
      modelFieldNames: () => ({ result: ["Term", "Definition"], error: null }),
    })

    expect(await caught(saveAnkiNotes({ fetch: anki.fetch }, { url: URL }, payload))).toEqual({
      kind: "needs_setup",
      reason: "model_field_missing",
      modelName: "Read Frog · Dictionary",
      fieldName: "Source",
    })
  })

  it("needs setup, before adding anything, when nothing goes into the note type's first field", async () => {
    const anki = fakeAnki({
      deckNames: () => ({ result: ["Default"], error: null }),
      modelNames: () => ({ result: ["Basic"], error: null }),
      modelFieldNames: () => ({ result: ["Front", "Back"], error: null }),
    })
    const { createModelFields: _created, ...base } = payload

    expect(
      await caught(
        saveAnkiNotes(
          { fetch: anki.fetch },
          { url: URL },
          {
            ...base,
            deckName: "Default",
            modelName: "Basic",
            requiredFields: ["Back"],
            notes: [{ fields: { Back: "luck" } }],
          },
        ),
      ),
    ).toEqual({
      kind: "needs_setup",
      reason: "first_field_unmapped",
      modelName: "Basic",
      fieldName: "Front",
    })
    expect(anki.actions()).not.toContain("addNote")
  })

  it("makes no note type it would leave without a first field", async () => {
    const anki = fakeAnki({
      deckNames: () => ({ result: ["Read Frog"], error: null }),
      modelNames: () => ({ result: ["Basic"], error: null }),
    })

    expect(
      await caught(
        saveAnkiNotes(
          { fetch: anki.fetch },
          { url: URL },
          {
            ...payload,
            requiredFields: ["Definition"],
            notes: [{ fields: { Definition: "luck" } }],
          },
        ),
      ),
    ).toMatchObject({ kind: "needs_setup", reason: "first_field_unmapped", fieldName: "Term" })
    expect(anki.actions()).not.toContain("createModel")
    expect(anki.actions()).not.toContain("addNote")
  })

  it("rejects a note whose first field is empty, naming that field", async () => {
    const anki = fakeAnki({
      deckNames: () => ({ result: ["Read Frog"], error: null }),
      modelNames: () => ({ result: ["Read Frog · Dictionary"], error: null }),
      modelFieldNames: () => ({ result: ["Term", "Definition", "Source"], error: null }),
      addNote: () => ({ result: null, error: "cannot create note because it is empty" }),
    })

    expect(await caught(saveAnkiNotes({ fetch: anki.fetch }, { url: URL }, payload))).toMatchObject(
      { kind: "rejected", reason: "empty_field", fieldName: "Term" },
    )
  })

  it("rejects what Anki refuses for another reason, keeping its message", async () => {
    const anki = fakeAnki({
      deckNames: () => ({ result: ["Read Frog"], error: null }),
      modelNames: () => ({ result: ["Read Frog · Dictionary"], error: null }),
      modelFieldNames: () => ({ result: ["Term", "Definition", "Source"], error: null }),
      addNote: () => ({ result: null, error: "Note has invalid cloze deletions" }),
    })

    expect(await caught(saveAnkiNotes({ fetch: anki.fetch }, { url: URL }, payload))).toEqual({
      kind: "rejected",
      reason: "unknown",
      message: "Note has invalid cloze deletions",
    })
  })

  // AnkiConnect 26.12.7.0 answers these, checked against its source.
  it.each([
    ["collection is not available", "collection_unavailable"],
    ["A collection operation is active.", "busy"],
    ["Collection lifecycle operation is active.", "busy"],
  ])("is unavailable, for Retry, when Anki says %s", async (message, reason) => {
    const anki = fakeAnki({ deckNames: () => ({ result: null, error: message }) })

    expect(await caught(saveAnkiNotes({ fetch: anki.fetch }, { url: URL }, payload))).toEqual({
      kind: "unavailable",
      reason,
      message,
    })
  })

  it("needs setup when AnkiConnect turns this extension away with an empty 403", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        ({
          ok: false,
          status: 403,
          json: async () => {
            throw new SyntaxError("empty body")
          },
        }) as unknown as Response,
    )

    expect(await caught(saveAnkiNotes({ fetch }, { url: URL }, payload))).toMatchObject({
      kind: "needs_setup",
      reason: "permission_denied",
    })
  })

  it("needs setup when AnkiConnect is too old for an action", async () => {
    const anki = fakeAnki({ deckNames: () => ({ result: null, error: "unsupported action" }) })

    expect(await caught(saveAnkiNotes({ fetch: anki.fetch }, { url: URL }, payload))).toMatchObject(
      { kind: "needs_setup", reason: "addon_outdated" },
    )
  })

  it("calls no address that isn't http(s)", async () => {
    const anki = fakeAnki({})

    for (const url of ["127.0.0.1:8765", "localhost:8765", "file:///tmp/anki"]) {
      expect(await caught(saveAnkiNotes({ fetch: anki.fetch }, { url }, payload))).toEqual({
        kind: "needs_setup",
        reason: "bad_url",
      })
    }
    expect(anki.fetch).not.toHaveBeenCalled()
  })

  it("carries on with the note type another save made at the same time", async () => {
    const anki = fakeAnki({
      deckNames: () => ({ result: ["Read Frog"], error: null }),
      modelNames: () => ({ result: ["Basic"], error: null }),
      createModel: () => ({ result: null, error: "Model name already exists" }),
      modelFieldNames: () => ({ result: ["Term", "Definition", "Source"], error: null }),
      addNote: () => ({ result: 1, error: null }),
    })

    const result = await saveAnkiNotes({ fetch: anki.fetch }, { url: URL }, payload)

    // Not "created": the other save made it, and says so.
    expect(result).toEqual({ ok: true, saved: 1, duplicates: 0 })
    expect(anki.actions()).toEqual([
      "deckNames",
      "modelNames",
      "createModel",
      "modelFieldNames",
      "addNote",
    ])
  })

  describe("several notes", () => {
    const notes = [
      { fields: { Term: "one", Definition: "1", Source: "" } },
      { fields: { Term: "", Definition: "2", Source: "" } },
      { fields: { Term: "three", Definition: "3", Source: "" } },
    ]
    const existingModel = {
      deckNames: () => ({ result: ["Read Frog"], error: null }),
      modelNames: () => ({ result: ["Read Frog · Dictionary"], error: null }),
      modelFieldNames: () => ({ result: ["Term", "Definition", "Source"], error: null }),
    }

    it("adds the others when Anki refuses one, and says which one didn't go in", async () => {
      const anki = fakeAnki({
        ...existingModel,
        addNote: (body) =>
          body.params.note.fields.Term === ""
            ? { result: null, error: "cannot create note because it is empty" }
            : { result: 1, error: null },
      })

      const result = await saveAnkiNotes({ fetch: anki.fetch }, { url: URL }, { ...payload, notes })

      expect(result).toEqual({
        ok: true,
        saved: 2,
        duplicates: 0,
        notSaved: {
          noteIndexes: [1],
          error: {
            kind: "rejected",
            reason: "empty_field",
            fieldName: "Term",
            message: "cannot create note because it is empty",
          },
        },
      })
    })

    it("stops when Anki itself fails, and counts the notes left as not saved", async () => {
      let added = 0
      const anki = fakeAnki({
        ...existingModel,
        addNote: () =>
          ++added === 1
            ? { result: 1, error: null }
            : { result: null, error: "collection is not available" },
      })

      const result = await saveAnkiNotes({ fetch: anki.fetch }, { url: URL }, { ...payload, notes })

      expect(result).toMatchObject({
        ok: true,
        saved: 1,
        notSaved: { noteIndexes: [1, 2], error: { reason: "collection_unavailable" } },
      })
      expect(anki.actions().filter((action) => action === "addNote")).toHaveLength(2)
    })

    it("fails when no note went in", async () => {
      const anki = fakeAnki({
        ...existingModel,
        addNote: () => ({ result: null, error: "cannot create note because it is empty" }),
      })

      expect(
        await caught(saveAnkiNotes({ fetch: anki.fetch }, { url: URL }, { ...payload, notes })),
      ).toMatchObject({ kind: "rejected", reason: "empty_field", fieldName: "Term" })
    })
  })
})

describe("probeAnki", () => {
  it("asks for permission without the key, then checks the key with version", async () => {
    const anki = fakeAnki({
      requestPermission: () => ({
        result: { permission: "granted", requireApikey: true, version: 6 },
        error: null,
      }),
      version: () => ({ result: 6, error: null }),
    })

    await probeAnki({ fetch: anki.fetch }, { url: URL, key: "k" })

    expect(anki.requests.map((request) => request.body)).toEqual([
      { action: "requestPermission", version: 6 },
      { action: "version", version: 6, key: "k" },
    ])
  })

  it("needs setup when Anki refused the permission, or wants a key it was not given", async () => {
    const denied = fakeAnki({
      requestPermission: () => ({ result: { permission: "denied" }, error: null }),
    })
    expect(await caught(probeAnki({ fetch: denied.fetch }, { url: URL }))).toEqual({
      kind: "needs_setup",
      reason: "permission_denied",
    })

    const keyed = fakeAnki({
      requestPermission: () => ({
        result: { permission: "granted", requireApikey: true },
        error: null,
      }),
    })
    expect(await caught(probeAnki({ fetch: keyed.fetch }, { url: URL }))).toEqual({
      kind: "needs_setup",
      reason: "bad_key",
    })
  })

  it("needs setup when AnkiConnect is too old: no requestPermission, or an older API", async () => {
    const tooOld = fakeAnki({})
    expect(await caught(probeAnki({ fetch: tooOld.fetch }, { url: URL }))).toMatchObject({
      kind: "needs_setup",
      reason: "addon_outdated",
    })

    const olderApi = fakeAnki({
      requestPermission: () => ({ result: { permission: "granted", version: 5 }, error: null }),
      version: () => ({ result: 5, error: null }),
    })
    expect(await caught(probeAnki({ fetch: olderApi.fetch }, { url: URL }))).toEqual({
      kind: "needs_setup",
      reason: "addon_outdated",
    })
    expect(olderApi.actions()).toEqual(["requestPermission"])
  })

  it("needs setup when the extension may ask but is turned away after (403)", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      const { action } = JSON.parse(init?.body as string)
      return action === "requestPermission"
        ? jsonResponse({ result: { permission: "granted", version: 6 }, error: null })
        : ({ ok: false, status: 403, json: async () => undefined } as unknown as Response)
    })

    expect(await caught(probeAnki({ fetch }, { url: URL }))).toMatchObject({
      kind: "needs_setup",
      reason: "permission_denied",
    })
  })
})
