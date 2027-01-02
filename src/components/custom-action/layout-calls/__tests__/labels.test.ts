import type { LayoutCall } from "@read-frog/layout-engine/contract"
import type { LayoutCallTrigger } from "@read-frog/layout-engine/dom"
import type { LayoutCallLabelDeps } from "../labels"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { describe, expect, it, vi } from "vitest"
import { i18n } from "@/utils/i18n"
import { getLayoutCallLabel, getLayoutCallPlace } from "../labels"

vi.mock("@/components/connected-app-icon", () => ({
  getSaveDestinationIconUrl: (destination: string) => `icon:${destination}`,
}))

const ACTION: SelectionToolbarCustomAction = {
  id: "action-1",
  name: "Words",
  enabled: true,
  icon: "tabler:book",
  providerId: "provider",
  systemPrompt: "",
  prompt: "",
  outputSchema: [{ id: "field-word", name: "Word", type: "string", description: "" }],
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
const ANKI_ACTION: SelectionToolbarCustomAction = {
  ...ACTION,
  id: "action-anki",
  saveDestination: "anki",
  anki: { enabled: true, deckName: "Read Frog", modelName: "Basic", mappings: [] },
}

function deps(overrides: Partial<LayoutCallLabelDeps> = {}): LayoutCallLabelDeps {
  return {
    findAction: (id) => [ACTION, ANKI_ACTION].find((action) => action.id === id) ?? null,
    connected: { anki: true, maimemo: true },
    notebaseName: (id) => (id === "n1" ? "My words" : undefined),
    ...overrides,
  }
}

const call = (name: string, args: LayoutCall["args"]): LayoutCall => ({ name, args })
const ADD = call("notebase.add", { notebase: "n1", c1: "cite" })

function trigger(overrides: Partial<LayoutCallTrigger> = {}): LayoutCallTrigger {
  return { kind: "call", calls: [ADD], group: [ADD], picked: false, state: "idle", ...overrides }
}

describe("getLayoutCallPlace", () => {
  it("is the Notebase a layout names, by the name the reader gave it", () => {
    expect(getLayoutCallPlace(ADD, deps())).toEqual({ destination: "notebase", name: "My words" })
    expect(getLayoutCallPlace(call("notebase.add", { notebase: "other" }), deps())).toEqual({
      destination: "notebase",
      name: undefined,
    })
  })

  it("is the app for a function that saves to one", () => {
    expect(getLayoutCallPlace(call("anki.add", { deck: "d", type: "t" }), deps())).toEqual({
      destination: "anki",
    })
    expect(getLayoutCallPlace(call("maimemo.add", { notepad: "p", word: "w" }), deps())).toEqual({
      destination: "maimemo",
    })
  })

  it("follows where the action saves, unless the layout says where", () => {
    const save = (action: string, to?: string) =>
      call("action.save", { action, ...(to !== undefined && { to }) })

    expect(getLayoutCallPlace(save("action-1"), deps())).toEqual({
      destination: "notebase",
      name: "Vocabulary",
    })
    expect(getLayoutCallPlace(save("action-anki"), deps())).toEqual({ destination: "anki" })
    expect(getLayoutCallPlace(save("action-anki", "notebase"), deps())).toEqual({
      destination: "notebase",
      name: "Vocabulary",
    })
    expect(getLayoutCallPlace(save("action-1", "maimemo"), deps())).toEqual({
      destination: "maimemo",
    })
    // A place that is none of the three is no place: the action's own.
    expect(getLayoutCallPlace(save("action-anki", "dropbox"), deps())).toEqual({
      destination: "anki",
    })
  })

  it("reads as the Notebase when the action's app is not connected, or the action is gone", () => {
    const save = call("action.save", { action: "action-anki" })

    expect(getLayoutCallPlace(save, deps({ connected: { anki: false, maimemo: true } }))).toEqual({
      destination: "notebase",
      name: "Vocabulary",
    })
    expect(getLayoutCallPlace(call("action.save", { action: "deleted" }), deps())).toEqual({
      destination: "notebase",
    })
  })
})

describe("getLayoutCallLabel", () => {
  it("names what a press does next, with the icon of where it saves", () => {
    const text = (state: LayoutCallTrigger["state"]) =>
      getLayoutCallLabel(trigger({ state }), deps())

    expect(text("idle")).toEqual({ icon: "icon:notebase", text: "layoutCalls.save" })
    expect(text("refused")).toEqual({ icon: "icon:notebase", text: "layoutCalls.save" })
    expect(text("busy")).toEqual({ icon: "icon:notebase", text: "action.saveToNotebaseSaving" })
    expect(text("done")).toEqual({ icon: "icon:notebase", text: "layoutCalls.saved" })
    expect(text("error")).toEqual({ icon: "icon:notebase", text: "connectedApps.toast.retry" })
  })

  it("says where a group's trigger saves, whether it saves all or the ticked ones", () => {
    const anki = call("anki.add", { deck: "d", type: "t", Front: "cite" })
    const all = (overrides: Partial<LayoutCallTrigger>) =>
      getLayoutCallLabel(trigger({ kind: "all", group: [anki, anki], ...overrides }), deps())

    // The mocked `t` drops what the key is filled with: the key says which words.
    expect(all({ calls: [anki, anki] })).toEqual({
      icon: "icon:anki",
      text: "layoutCalls.withCount",
    })
    expect(all({ calls: [] })).toEqual({ icon: "icon:anki", text: "layoutCalls.saveAllTo" })
    expect(all({ calls: [], picked: true })).toEqual({
      icon: "icon:anki",
      text: "layoutCalls.savePickedTo",
    })
  })

  it("sets an app's Latin name off from Chinese words, and leaves a Notebase's name as written", () => {
    // The mocked `t` gives keys: stand in the messages a Chinese interface has.
    const messages: Record<string, string> = {
      "layoutCalls.saveAllTo": "全部保存到$1",
      "layoutCalls.savePickedTo": "$1に保存",
      "layoutCalls.namedPlace": "「$1」",
      "connectedApps.names.anki": "Anki",
      "connectedApps.names.maimemo": "墨墨背单词",
    }
    vi.spyOn(i18n, "t").mockImplementation((key: string, [name = ""]: string[] = []) =>
      (messages[key] ?? key).replace("$1", name),
    )
    const all = (group: LayoutCall, picked = false) =>
      getLayoutCallLabel(trigger({ kind: "all", calls: [], group: [group], picked }), {
        ...deps(),
        notebaseName: () => "My单词本",
      })?.text

    expect(all(call("anki.add", { deck: "d", type: "t" }))).toBe("全部保存到 Anki")
    expect(all(call("anki.add", { deck: "d", type: "t" }), true)).toBe("Anki に保存")
    expect(all(call("maimemo.add", { notepad: "p", word: "w" }))).toBe("全部保存到墨墨背单词")
    expect(all(ADD)).toBe("全部保存到「My单词本」")
    vi.restoreAllMocks()
  })

  // A press would have them refused (writes.ts): the count is of what it saves.
  it("counts only the notes a group's trigger can save", () => {
    const list = call("notebase.add", { notebase: "n1", c1: ["a list"] })
    const word = call("maimemo.add", { notepad: "p", word: { not: "a word" } })
    const fields = call("action.save", { action: "action-1", "field-word": ["a list"] })
    const said = vi.spyOn(i18n, "t")
    const count = (calls: LayoutCall[]) => {
      said.mockClear()
      getLayoutCallLabel(trigger({ kind: "all", calls, group: calls }), deps())
      const counted = (said.mock.calls as unknown[][]).find(
        ([key]) => key === "layoutCalls.withCount",
      )
      return (counted?.[1] as string[] | undefined)?.[1]
    }

    const other = call("notebase.add", { notebase: "n1", c1: "trust" })
    expect(count([ADD, list, other, word, fields])).toBe("2")
    // None of them: the trigger says where, and no number.
    expect(count([list, word])).toBeUndefined()
    // A call a press may still save is counted, an action that is gone too: the press says so.
    expect(count([ADD, call("action.save", { action: "deleted", "field-word": "cite" })])).toBe("2")
    vi.restoreAllMocks()
  })

  // Two rows of one word, each with other examples: what no note keeps makes no second note.
  it("counts the triggers that save one note as one", () => {
    const said = vi.spyOn(i18n, "t")
    const count = (calls: LayoutCall[]) => {
      said.mockClear()
      getLayoutCallLabel(trigger({ kind: "all", calls, group: calls }), deps())
      const counted = (said.mock.calls as unknown[][]).find(
        ([key]) => key === "layoutCalls.withCount",
      )
      return (counted?.[1] as string[] | undefined)?.[1]
    }
    const cite = (examples: string[]) =>
      call("notebase.add", { notebase: "n1", c1: "cite", c2: examples })
    const follow = (examples: string[], to?: string) =>
      call("action.save", {
        action: "action-1",
        "field-word": "cite",
        "not-a-field": examples,
        ...(to !== undefined && { to }),
      })
    const word = (text: string) => call("maimemo.add", { notepad: "p", word: text })
    const anki = call("anki.add", { deck: "d", type: "t", Front: "cite" })

    expect(count([cite(["one"]), cite(["two"]), ADD])).toBe("1")
    expect(count([cite(["one"]), call("notebase.add", { notebase: "n2", c1: "cite" })])).toBe("2")
    expect(count([follow(["one"]), follow(["two"]), follow(["one"], "anki")])).toBe("2")
    expect(count([word("cite"), word("cite"), word("trust")])).toBe("2")
    // Anki is sent every note, and says itself which it has.
    expect(count([anki, anki])).toBe("2")
    vi.restoreAllMocks()
  })

  it("leaves a trigger that names no call alone", () => {
    expect(getLayoutCallLabel(trigger({ kind: "all", calls: [], group: [] }), deps())).toBeNull()
  })
})
