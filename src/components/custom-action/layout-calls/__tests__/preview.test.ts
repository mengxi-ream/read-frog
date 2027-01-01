import type { LayoutCall } from "@read-frog/layout-engine/contract"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CUSTOM_ACTION_FUNCTIONS } from "@/utils/layout-host/functions"
import { createLayoutCallRunner } from "../functions"
import { createPreviewFunctions } from "../preview"

const call = (name: string, args: LayoutCall["args"]): LayoutCall => ({ name, args })

describe("the preview's functions", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("shows a level, and one of a list's values as saved before", async () => {
    const run = createLayoutCallRunner(createPreviewFunctions(() => null))

    await expect(
      run([
        call("vocab.profile", { lang: "ja" }),
        call("notebase.find", { notebase: "n1", values: ["a", "b", "c", "d"], show: "c2" }),
        call("notebase.find", { notebase: "n1", values: ["only"], show: "c2" }),
        call("notebase.find", { notebase: "n1", values: "one", show: "c2" }),
        // As a card: a list with nothing to ask about gives nil, not an empty list.
        call("notebase.find", { notebase: "n1", values: [], show: "c2" }),
        call("notebase.find", { notebase: "n1", values: [null, { a: 1 }, " "], show: "c2" }),
      ]),
    ).resolves.toEqual([
      { ok: true, value: { level: "B2" } },
      { ok: true, value: [{ value: "c", show: "layoutCalls.previewSaved" }] },
      { ok: true, value: [{ value: "only", show: "layoutCalls.previewSaved" }] },
      { ok: true, value: [{ value: "one", show: "layoutCalls.previewSaved" }] },
      { ok: false },
      { ok: false },
    ])
  })

  // As a card: without `show`, a note found has nothing of its own to show.
  it("shows nothing of a note found when the layout asks for no column of it", async () => {
    const run = createLayoutCallRunner(createPreviewFunctions(() => null))

    await expect(
      run([call("notebase.find", { notebase: "n1", values: ["a", "b", "c"] })]),
    ).resolves.toEqual([{ ok: true, value: [{ value: "c" }] }])
  })

  it("takes every save as done after a moment, without saving anything", async () => {
    const run = createLayoutCallRunner(createPreviewFunctions(() => null))
    // A copied layout too: its Notebase and its action need not be the reader's.
    const args: Record<string, LayoutCall["args"]> = {
      "notebase.add": { notebase: "someone-else's", c1: "cite" },
      "action.save": { action: "someone-else's", "field-word": "cite" },
      "anki.add": { deck: "d", type: "t", Front: "cite" },
      "maimemo.add": { notepad: "p", word: "cite" },
    }
    const writes = Object.entries(CUSTOM_ACTION_FUNCTIONS).flatMap(([name, spec]) =>
      spec.kind === "mutation" ? [call(name, args[name] ?? {})] : [],
    )
    expect(writes).toHaveLength(4)

    let settled = false
    const saved = run(writes).then((results) => {
      settled = true
      return results
    })
    await vi.advanceTimersByTimeAsync(500)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    await expect(saved).resolves.toEqual(writes.map(() => ({ ok: true })))
  })

  // What a card would refuse for what the layout gives it, the preview refuses too.
  it("refuses a save that holds nothing to save, for the reason a card gives", async () => {
    const action = {
      id: "action-1",
      outputSchema: [{ id: "field-word", name: "Word", type: "string", description: "" }],
    } as SelectionToolbarCustomAction
    const run = createLayoutCallRunner(
      createPreviewFunctions((id) => (id === action.id ? action : null)),
    )
    const refused = (error: string) => ({ ok: false, error, refused: true })

    const saved = run([
      call("notebase.add", { notebase: "n1", c1: ["a list"] }),
      call("notebase.add", { notebase: "n1", c1: "cite", c2: ["a list"] }),
      call("anki.add", { deck: "d", type: "t", Front: { an: "object" } }),
      call("maimemo.add", { notepad: "p", word: ["cite"] }),
      call("action.save", { action: "action-1", "field-word": ["cite"] }),
      call("action.save", { action: "action-1", "field-word": "cite" }),
    ])
    await vi.advanceTimersByTimeAsync(700)

    await expect(saved).resolves.toEqual([
      refused("layoutCalls.invalidContent"),
      { ok: true },
      refused("layoutCalls.invalidContent"),
      refused("layoutCalls.invalidContent"),
      refused("layoutCalls.invalidContent"),
      { ok: true },
    ])
  })
})
