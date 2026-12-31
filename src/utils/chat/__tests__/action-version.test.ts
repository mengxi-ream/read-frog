import type { ActionDefinition, ChatActionVersion } from "../action-version"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { runInNewContext } from "node:vm"
import { DEFAULT_LAYOUT } from "@read-frog/layout-engine/presets"
import { describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { actionVersionChanges, actionVersionState, toActionDefinition } from "../action-version"

const explain: SelectionToolbarCustomAction = {
  id: "explain",
  name: "Explain",
  icon: "tabler:star",
  enabled: true,
  providerId: "p1",
  systemPrompt: "Explain the text.\nWrite in English.\nKeep it short.",
  prompt: "{{selection}}",
  outputSchema: [
    { id: "a", name: "Explanation", type: "string", description: "What it means." },
    { id: "b", name: "Origin", type: "string", description: "Where it comes from." },
  ],
  layout: DEFAULT_LAYOUT,
}
const dictionary = getBuiltInDictionaryAction(DEFAULT_CONFIG.selectionToolbar)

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
    providerId: "p1",
    example: { selection: "frog", targetCode: "en", answer: {} },
  }
}

const settings = (...customActions: SelectionToolbarCustomAction[]) => ({
  ...DEFAULT_CONFIG.selectionToolbar,
  customActions,
})

describe("how a version of an AI action stands", () => {
  it("is saved while the action is that version, whatever else the user set for it", () => {
    const shorter = version({ systemPrompt: "Explain briefly." }, { from: explain })
    const saved = { ...explain, systemPrompt: "Explain briefly.", providerId: "p2", enabled: false }
    expect(actionVersionState(settings(saved), shorter, [shorter])).toBe("saved")
  })

  // As Firefox gives them to the panel in a page. Saved, the version read as changed elsewhere.
  it("is saved when it holds the objects of another window", () => {
    const shorter = version({ systemPrompt: "Explain briefly." }, { from: explain })
    const foreign: ChatActionVersion = runInNewContext("JSON.parse(text)", {
      text: JSON.stringify(shorter),
    })
    expect(foreign.action.outputSchema.constructor).not.toBe(Array)
    const saved = { ...explain, systemPrompt: "Explain briefly." }
    expect(actionVersionState(settings(saved), foreign, [foreign])).toBe("saved")
    expect(actionVersionState(settings(explain), foreign, [foreign])).toBe("open")
  })

  it("can be saved over the action as it was, or as any of the chat's versions has it", () => {
    const first = version({ name: "First" }, { from: explain })
    const second = version({ name: "Second" }, { from: { ...explain, name: "First" } })
    const chat = [first, second]
    expect(actionVersionState(settings(explain), first, chat)).toBe("open")
    // Saved, the second one can still give way to the first.
    expect(actionVersionState(settings({ ...explain, name: "Second" }), first, chat)).toBe("open")
  })

  it("can no longer be saved once the action was changed elsewhere, or is gone", () => {
    const first = version({ name: "First" }, { from: explain })
    const edited = { ...explain, systemPrompt: "Edited on the options page." }
    expect(actionVersionState(settings(edited), first, [first])).toBe("outdated")
    expect(actionVersionState(settings(), first, [first])).toBe("outdated")
  })

  it("can be saved again when a new action, or a copy of Read Frog's own, is gone", () => {
    const created = version({ id: "new" })
    const copy = version(
      { id: "copy" },
      { from: dictionary, replaces: BUILT_IN_DICTIONARY_ACTION_ID },
    )
    for (const one of [created, copy]) {
      expect(actionVersionState(settings(), one, [one])).toBe("open")
      const saved = { ...one.action, providerId: "p1" }
      expect(actionVersionState(settings(saved), one, [one])).toBe("saved")
    }
  })
})

describe("what a version changes", () => {
  it("is each thing that differs, with the lines taken out and put in", () => {
    const changed = version(
      {
        name: "Explain it",
        icon: "tabler:book",
        systemPrompt: "Explain the text.\nWrite in French.\nKeep it short.",
        outputSchema: [
          { ...explain.outputSchema[0]!, description: "What it means, in one line." },
          { id: "c", name: "Example", type: "string", description: "A sentence with it." },
        ],
      },
      { from: explain },
    )
    expect(actionVersionChanges(changed)).toEqual([
      { kind: "changed", what: "name", before: "Explain", after: "Explain it" },
      { kind: "changed", what: "icon" },
      {
        kind: "changed",
        what: "instructions",
        before: "Write in English.",
        after: "Write in French.",
      },
      {
        kind: "changed",
        what: "part",
        part: "Explanation",
        before: "What it means.",
        after: "What it means, in one line.",
      },
      { kind: "added", what: "part", part: "Example", after: "A sentence with it." },
      { kind: "removed", what: "part", part: "Origin", before: "Where it comes from." },
    ])
  })

  it("tells of another order and another look, which no words show", () => {
    const [first, second] = explain.outputSchema
    expect(
      actionVersionChanges(
        version(
          { outputSchema: [second!, first!], layout: "<b>{{ value.Origin }}</b>" },
          { from: explain },
        ),
      ),
    ).toEqual([
      {
        kind: "changed",
        what: "order",
        before: "Explanation, Origin",
        after: "Origin, Explanation",
      },
      { kind: "changed", what: "look" },
    ])
  })

  it("is all of the words of a new action", () => {
    expect(actionVersionChanges(version({ id: "new" }))).toEqual([
      {
        kind: "added",
        what: "instructions",
        after: `${explain.systemPrompt}\n\n{{selection}}`,
      },
      { kind: "added", what: "part", part: "Explanation", after: "What it means." },
      { kind: "added", what: "part", part: "Origin", after: "Where it comes from." },
    ])
  })
})
