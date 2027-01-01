import type { ActionDefinition, ChatActionVersion } from "../action-version"
import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { DEFAULT_LAYOUT } from "@read-frog/layout-engine/presets"
import { createStore } from "jotai"
import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { writeConfigAtom } from "@/utils/atoms/config"
import { getLocalConfig } from "@/utils/config/storage"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  BUILT_IN_DICTIONARY_ACTION_ID,
  BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID,
} from "@/utils/constants/custom-action"
import {
  findSelectionToolbarAction,
  getBuiltInDictionaryAction,
  patchSelectionToolbarAction,
  resolveDifficultWordLookupAction,
  resolveWordLookupAction,
} from "@/utils/custom-actions"
import { skipNotebaseFields } from "@/utils/notebase/mapping"
import { getSelectionToolbarItems } from "@/utils/selection-toolbar-items"
import { toActionDefinition } from "../action-version"
import { withVersionSaved, withVersionUndone } from "../action-version-save"

const DICTIONARY = BUILT_IN_DICTIONARY_ACTION_ID
const COPY = "copy"
const MODEL = Object.keys(DEFAULT_CONFIG.builtInAi.models)[0] ?? "claude-haiku-4.5"

const notebook = (...fieldIds: string[]) => ({
  notebaseId: "notebook",
  notebaseNameSnapshot: "Words",
  connectedAccount: { id: "user", name: "Reader", email: "reader@example.com", image: null },
  mappings: fieldIds.map((id) => ({
    id: `link-${id}`,
    localFieldId: id,
    notebaseColumnId: `column-${id}`,
    notebaseColumnNameSnapshot: id,
  })),
})

const explain: SelectionToolbarCustomAction = {
  id: "explain",
  name: "Explain",
  icon: "tabler:star",
  enabled: true,
  providerId: "p1",
  shortcut: "Alt+E",
  systemPrompt: "Explain the text.",
  prompt: "{{selection}}",
  outputSchema: [
    { id: "a", name: "Explanation", type: "string", description: "What it means." },
    { id: "b", name: "Origin", type: "string", description: "Where it comes from." },
  ],
  layout: DEFAULT_LAYOUT,
  notebaseConnection: notebook("a", "b"),
}

let made = 0
function version(
  change: Partial<ActionDefinition>,
  { from, replaces }: Pick<ChatActionVersion, "from" | "replaces"> = {},
): ChatActionVersion {
  return {
    id: `v${(made += 1)}`,
    action: { ...toActionDefinition(from ?? explain), ...change },
    from,
    replaces,
    providerId: "p2",
    example: { selection: "frog", targetCode: "en", answer: {} },
  }
}

// Written as the panel writes it, so that what comes back is what the schema takes.
async function write(update: (config: Config) => Partial<Config>): Promise<Config> {
  await createStore().set(writeConfigAtom, update)
  return (await getLocalConfig())!
}
const save = async (one: ChatActionVersion, chat: ChatActionVersion[] = [one]) =>
  await write((config) => withVersionSaved(config, one, chat))
const undo = async (one: ChatActionVersion) =>
  await write((config) => withVersionUndone(config, one))

/** As the options page writes what the user sets for an action. */
const set = async (id: string, patch: Parameters<typeof patchSelectionToolbarAction>[2]) =>
  await write(({ selectionToolbar }) => ({
    selectionToolbar: patchSelectionToolbarAction(selectionToolbar, id, patch),
  }))

const actionIn = ({ selectionToolbar }: Config, id: string) =>
  findSelectionToolbarAction(selectionToolbar, id)
/** What a save of the action's answer writes where. */
const links = (config: Config, id = "explain") =>
  actionIn(config, id)!.notebaseConnection?.mappings.map(
    ({ localFieldId, notebaseColumnId }) => `${localFieldId} → ${notebaseColumnId}`,
  )
/** The toolbar as the user sees it. */
const toolbar = (config: Config) =>
  getSelectionToolbarItems(config)
    .filter((item) => item.shown)
    .map(({ id, pinned }) => (pinned ? id : `${id} (in the menu)`))

async function seed(change: (config: Config) => void): Promise<Config> {
  const config = structuredClone(DEFAULT_CONFIG)
  change(config)
  return await write(() => config)
}

beforeEach(() => fakeBrowser.reset())

describe("saving a version of the user's own action", () => {
  it("changes what the version is about, and nothing the user set besides", async () => {
    await seed((config) => (config.selectionToolbar.customActions = [explain]))
    const shorter = version({ systemPrompt: "Explain briefly." }, { from: explain })

    const saved = actionIn(await save(shorter), "explain")
    expect(saved).toMatchObject({ ...explain, systemPrompt: "Explain briefly." })

    expect(actionIn(await undo(shorter), "explain")).toMatchObject(explain)
  })

  it("puts one that was off on the toolbar, until it is undone", async () => {
    const off = { ...explain, enabled: false }
    await seed((config) => (config.selectionToolbar.customActions = [off]))
    const shorter = version({ systemPrompt: "Explain briefly." }, { from: off })

    expect(toolbar(await save(shorter))).toContain("explain")
    expect(toolbar(await undo(shorter))).not.toContain("explain")
  })

  it("gives a part back its notebook column with an undo, but for a column taken since", async () => {
    await seed((config) => (config.selectionToolbar.customActions = [explain]))
    const without = version({ outputSchema: [explain.outputSchema[0]!] }, { from: explain })

    expect(links(await save(without))).toEqual(["a → column-a"])
    expect(links(await undo(without))).toEqual(["a → column-a", "b → column-b"])

    await save(without)
    await set("explain", {
      notebaseConnection: {
        ...notebook("a"),
        mappings: [{ ...notebook("a").mappings[0]!, notebaseColumnId: "column-b" }],
      },
    })
    expect(links(await undo(without))).toEqual(["a → column-b"])
  })

  it("gives a part back its notebook column when a later version has the part again", async () => {
    const skips = { ...explain, notebaseConnection: skipNotebaseFields(notebook("a", "b"), ["a"]) }
    await seed((config) => (config.selectionToolbar.customActions = [skips]))
    const tone = { id: "c", name: "Tone", type: "string", description: "Its tone." } as const
    const without = version({ outputSchema: [tone] }, { from: skips })
    const removed = actionIn(await save(without), "explain")!
    expect(removed.notebaseConnection!.mappings).toEqual([])

    const back = version({ outputSchema: explain.outputSchema }, { from: removed })
    const { notebaseConnection } = actionIn(await save(back, [without, back]), "explain")!
    expect(notebaseConnection).toEqual(skips.notebaseConnection)
  })

  it("leaves a notebook column the user turned off since turned off after an undo", async () => {
    await seed((config) => (config.selectionToolbar.customActions = [explain]))
    const shorter = version({ systemPrompt: "Explain briefly." }, { from: explain })
    const saved = actionIn(await save(shorter), "explain")!
    await set("explain", {
      notebaseConnection: skipNotebaseFields(saved.notebaseConnection!, ["b"]),
    })

    const undone = await undo(shorter)
    expect(links(undone)).toEqual(["a → column-a"])
    expect(actionIn(undone, "explain")!.notebaseConnection!.skippedFieldIds).toEqual(["b"])
  })

  it("leaves an action that was changed elsewhere since as it is", async () => {
    const edited = { ...explain, systemPrompt: "Edited on the options page." }
    const before = await seed((config) => (config.selectionToolbar.customActions = [edited]))
    const shorter = version({ systemPrompt: "Explain briefly." }, { from: explain })

    expect(await save(shorter)).toEqual(before)
    expect(await undo(shorter)).toEqual(before)
  })
})

describe("saving a new action", () => {
  it("adds it on the AI it was tried on, and an undo takes it away again", async () => {
    const before = await seed(() => {})
    const created = version({ id: "new", name: "New" })

    const after = await save(created)
    expect(actionIn(after, "new")).toMatchObject({ ...created.action, providerId: "p2" })
    expect(toolbar(after)).toEqual([...toolbar(before), "new"])

    const undone = await undo(created)
    expect(undone.selectionToolbar).toEqual(before.selectionToolbar)
  })
})

describe("saving the user's copy of one of Read Frog's own actions", () => {
  const seedDictionary = async (state: Partial<SelectionToolbarCustomAction> = {}) =>
    await seed((config) => {
      const { selectionToolbar } = config
      selectionToolbar.order = [
        "translate",
        BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID,
        DICTIONARY,
        "speak",
      ]
      selectionToolbar.unpinned = [DICTIONARY]
      selectionToolbar.noteSuggestion.actionId = DICTIONARY
      selectionToolbar.builtInActions.dictionary = {
        enabled: state.enabled !== false,
        providerId: "p1",
        notebaseConnection: notebook("default-dictionary-term", "default-dictionary-memory-tips"),
      }
      config.videoSubtitles.wordLookupActionId = DICTIONARY
      config.difficultWords.lookupActionId = DICTIONARY
      config.builtInAi.models = { [MODEL]: { reasoning: { [DICTIONARY]: "high" } } }
    })
  const copyOf = ({ selectionToolbar }: Config, change: Partial<ActionDefinition> = {}) =>
    version(
      { id: COPY, systemPrompt: "Shorter.", ...change },
      { from: getBuiltInDictionaryAction(selectionToolbar), replaces: DICTIONARY },
    )

  it("gives the copy the original's place, key, AI and notebook, and turns the original off", async () => {
    const before = await seedDictionary()
    const original = actionIn(before, DICTIONARY)!
    const copy = copyOf(before)

    const after = await save(copy)
    expect(toolbar(after)).toEqual(toolbar(before).map((item) => item.replace(DICTIONARY, COPY)))
    expect(actionIn(after, COPY)).toMatchObject({
      systemPrompt: "Shorter.",
      enabled: true,
      providerId: "p1",
      shortcut: original.shortcut,
      notebaseConnection: original.notebaseConnection,
    })
    // One key runs one action. Its notebook stays: words saved from a page go there.
    expect(actionIn(after, DICTIONARY)).toMatchObject({
      enabled: false,
      shortcut: "",
      notebaseConnection: original.notebaseConnection,
    })
    // Whatever looked words up with the original does with the copy.
    expect(after.selectionToolbar.noteSuggestion.actionId).toBe(COPY)
    expect(after.videoSubtitles.wordLookupActionId).toBe(COPY)
    expect(after.difficultWords.lookupActionId).toBe(COPY)
    expect(after.builtInAi.models[MODEL]!.reasoning).toMatchObject({ [COPY]: "high" })
  })

  it.each([
    ["deleted, so that the Dictionary does", "gone", DICTIONARY, COPY],
    ["turned off, so that the Dictionary does", "explain", DICTIONARY, COPY],
    ["one that is on", BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID, DICTIONARY, undefined],
    [
      "the original",
      BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID,
      BUILT_IN_SENTENCE_ANALYSIS_ACTION_ID,
      COPY,
    ],
  ] as const)(
    "looks words up as before when the action picked for that is %s",
    async (_, picked, replaces, copyLooksUp) => {
      const before = await seed((config) => {
        config.selectionToolbar.customActions = [{ ...explain, enabled: false }]
        config.videoSubtitles.wordLookupActionId = picked
        config.difficultWords.lookupActionId = picked
      })
      const lookups = (config: Config) =>
        [resolveWordLookupAction(config), resolveDifficultWordLookupAction(config)].map(
          ({ id, enabled }) => (enabled ? id : `${id} is off`),
        )
      const from = actionIn(before, replaces)!
      const copy = version({ id: COPY, systemPrompt: "Shorter." }, { from, replaces })

      const now = copyLooksUp ?? picked
      expect(lookups(await save(copy))).toEqual([now, now])
      expect(lookups(await undo(copy))).toEqual(lookups(before))
    },
  )

  it("puts everything back with an undo, and keeps what the user set for the copy since", async () => {
    const before = await seedDictionary()
    const without = before.selectionToolbar.builtInActions.dictionary
    const parts = getBuiltInDictionaryAction(before.selectionToolbar).outputSchema
    const copy = copyOf(before, {
      outputSchema: parts.filter(({ id }) => id !== "default-dictionary-memory-tips"),
    })
    await save(copy)

    const undone = await undo(copy)
    expect(toolbar(undone)).toEqual(toolbar(before))
    expect(actionIn(undone, DICTIONARY)).toEqual(actionIn(before, DICTIONARY))
    expect(undone.selectionToolbar.customActions).toEqual([])
    expect(undone.selectionToolbar.noteSuggestion.actionId).toBe(DICTIONARY)
    expect(undone.videoSubtitles.wordLookupActionId).toBe(DICTIONARY)
    expect(undone.difficultWords.lookupActionId).toBe(DICTIONARY)

    await save(copy)
    await set(COPY, { providerId: "p3", shortcut: "Alt+Shift+Y" })
    expect(actionIn(await undo(copy), DICTIONARY)).toMatchObject({
      enabled: true,
      providerId: "p3",
      shortcut: "Alt+Shift+Y",
      notebaseConnection: without.notebaseConnection,
    })
  })

  it("leaves what the user turned off for the copy since turned off after an undo", async () => {
    const before = await seedDictionary()
    const copy = copyOf(before)
    const { notebaseConnection } = actionIn(await save(copy), COPY)!
    await set(COPY, {
      notebaseConnection: skipNotebaseFields(notebaseConnection!, ["default-dictionary-term"]),
    })
    expect(links(await undo(copy), DICTIONARY)).toEqual([
      "default-dictionary-memory-tips → column-default-dictionary-memory-tips",
    ])

    await save(copy)
    await set(COPY, { notebaseConnection: undefined })
    expect(links(await undo(copy), DICTIONARY)).toBeUndefined()
  })

  // Off, the original can still be linked: a layout's button that follows it
  // saves through it, and the dialog that makes its notebook links it.
  it("keeps the notebook the original was linked to while off, when the copy never had one", async () => {
    const before = await seed((config) => {
      config.selectionToolbar.builtInActions.dictionary = { enabled: true, providerId: "p1" }
    })
    expect(links(before, DICTIONARY)).toBeUndefined()
    const copy = copyOf(before)
    expect(links(await save(copy), COPY)).toBeUndefined()

    await set(DICTIONARY, { notebaseConnection: notebook("default-dictionary-term") })
    const undone = await undo(copy)
    expect(actionIn(undone, DICTIONARY)).toMatchObject({ enabled: true })
    expect(links(undone, DICTIONARY)).toEqual([
      "default-dictionary-term → column-default-dictionary-term",
    ])

    // One the user gave the copy since is the one that comes back, as before.
    await save(copy)
    await set(COPY, { notebaseConnection: notebook("default-dictionary-definition") })
    expect(links(await undo(copy), DICTIONARY)).toEqual([
      "default-dictionary-definition → column-default-dictionary-definition",
    ])
  })

  it("leaves the original's key where it is when the original was off, as another action may have it", async () => {
    const before = await seedDictionary({ enabled: false })
    const copy = copyOf(before)

    const after = await save(copy)
    expect(actionIn(after, COPY)?.shortcut).toBeUndefined()
    expect(actionIn(after, DICTIONARY)).toEqual(actionIn(before, DICTIONARY))
    expect(toolbar(after)).toContain(`${COPY} (in the menu)`)

    expect(toolbar(await undo(copy))).toEqual(toolbar(before))
  })

  it("undoes a later version of a copy that is saved to that copy, not to the original", async () => {
    const before = await seedDictionary()
    const first = copyOf(before)
    const saved = actionIn(await save(first), COPY)!
    const second = version(
      { systemPrompt: "Shorter still." },
      { from: saved, replaces: DICTIONARY },
    )
    const chat = [first, second]

    expect(actionIn(await save(second, chat), COPY)!.systemPrompt).toBe("Shorter still.")
    const undone = await undo(second)
    expect(actionIn(undone, COPY)!.systemPrompt).toBe("Shorter.")
    expect(actionIn(undone, DICTIONARY)!.enabled).toBe(false)
  })
})
