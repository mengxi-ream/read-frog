import type { ActionDefinition, ChatActionVersion } from "../action-version"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { runInNewContext } from "node:vm"
import { DEFAULT_LAYOUT } from "@read-frog/layout-engine/presets"
import { describe, expect, it } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import {
  actionVersionBase,
  actionVersionChanges,
  actionVersionState,
  toActionDefinition,
} from "../action-version"
import savedCards from "./saved-cards.json"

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
/** The first version of the user's copy of the dictionary. */
const dictionaryCopy = (change: Partial<ActionDefinition> = {}) =>
  version({ id: "copy", ...change }, { from: dictionary, replaces: BUILT_IN_DICTIONARY_ACTION_ID })
const asSaved = ({ action }: ChatActionVersion): SelectionToolbarCustomAction => ({
  ...action,
  providerId: "p1",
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
    // Nor does it change the order of parts that are where they were.
    expect(actionVersionChanges(foreign.action, explain).map(({ what }) => what)).toEqual([
      "instructions",
    ])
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

    // Nor once a version made of the changed action is saved: this one would still undo the change.
    const second = version({ name: "Second" }, { from: edited })
    const chat = [first, second]
    expect(actionVersionState(settings(edited), second, chat)).toBe("open")
    expect(actionVersionState(settings(asSaved(second)), first, chat)).toBe("outdated")
  })

  it("can be saved again when a new action, or a copy of Read Frog's own, is gone", () => {
    for (const first of [version({ id: "new" }), dictionaryCopy({ name: "Words" })]) {
      expect(actionVersionState(settings(), first, [first])).toBe("open")
      const saved = asSaved(first)
      expect(actionVersionState(settings(saved), first, [first])).toBe("saved")

      // A version made of the saved one is as good as the first when that is taken back.
      const second = version({ name: "Second" }, { from: saved, replaces: first.replaces })
      expect(actionVersionState(settings(), second, [first, second])).toBe("open")
    }
  })

  it("has nothing to save when it takes back in the chat what was never saved", () => {
    const back = version({}, { from: explain })
    const chat = [version({ name: "First" }, { from: explain }), back]
    expect(actionVersionState(settings(explain), back, chat)).toBe("unchanged")
    // It is a version like any other once the action is another.
    expect(actionVersionState(settings({ ...explain, name: "First" }), back, chat)).toBe("open")

    // One with no layout is shown as the list it is made one of here.
    const bare = { ...explain, layout: undefined }
    const list = version({ layout: DEFAULT_LAYOUT }, { from: bare })
    expect(actionVersionState(settings(bare), list, [list])).toBe("unchanged")

    // A copy that is what its original is would only take that one's place.
    const copy = dictionaryCopy()
    expect(actionVersionState(settings(), copy, [copy])).toBe("unchanged")
    // Saved all the same, it has: there is that to undo.
    expect(actionVersionState(settings(asSaved(copy)), copy, [copy])).toBe("saved")
  })
})

describe("a version of an action with a card an earlier Read Frog built", () => {
  const { outputSchema, layout } = dictionary
  const saved = { ...explain, outputSchema, layout: savedCards.dictionary }

  it("has nothing to save when only the card's directions are new", () => {
    const asBefore = version({ layout }, { from: saved })
    expect(actionVersionState(settings(saved), asBefore, [asBefore])).toBe("unchanged")
  })

  it("would undo what the user changed by hand, if only a direction", () => {
    const mine = { ...saved, layout: '<p>{{ ["Term"] }}</p>' }
    const shorter = version({ systemPrompt: "Explain briefly." }, { from: mine })
    const turned = { ...mine, layout: '<p dir="rtl">{{ ["Term"] }}</p>' }
    expect(actionVersionState(settings(turned), shorter, [shorter])).toBe("outdated")
  })
})

describe("what a version is compared with", () => {
  const baseOf = (one: ChatActionVersion, ...customActions: SelectionToolbarCustomAction[]) => {
    const selectionToolbar = settings(...customActions)
    return actionVersionBase(
      selectionToolbar,
      one,
      actionVersionState(selectionToolbar, one, [one, second]),
    )
  }
  const second = version({ name: "Second" }, { from: explain })

  it("is the action it would be saved over, while it can be saved", () => {
    const first = version({ name: "First" }, { from: explain })
    expect(baseOf(first, explain)).toEqual(explain)
    // Another version is saved since: that one is what saving this would change.
    expect(baseOf(first, asSaved(second))).toEqual(asSaved(second))
    expect(baseOf(dictionaryCopy({ name: "Words" }))?.id).toBe(BUILT_IN_DICTIONARY_ACTION_ID)
    expect(baseOf(version({ id: "new" }))).toBeUndefined()
  })

  it("is what an undo puts back once it is saved", () => {
    const first = version({ name: "First" }, { from: explain })
    expect(baseOf(first, asSaved(first))).toBe(explain)
  })
})

describe("what a version changes", () => {
  it("is each thing that differs, with the lines taken out and put in", () => {
    const changed: ActionDefinition = {
      ...explain,
      name: "Explain it",
      icon: "tabler:book",
      systemPrompt: "Explain the text.\nWrite in French.\nKeep it short.",
      outputSchema: [
        { ...explain.outputSchema[0]!, description: "What it means, in one line." },
        { id: "c", name: "Example", type: "string", description: "A sentence with it." },
      ],
    }
    expect(actionVersionChanges(changed, explain)).toEqual([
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

  // A page can talk the model into any of these, and the list has to give it away.
  it.each([
    [
      "a rule that moved",
      { systemPrompt: "Keep it short.\nExplain the text.\nWrite in English." },
      { before: "Keep it short.", after: "Keep it short." },
    ],
    [
      "one of two rules that are the same",
      { systemPrompt: `${explain.systemPrompt}\nExplain the text.` },
      { before: "", after: "Explain the text." },
    ],
    [
      "a rule that went to the message",
      {
        systemPrompt: "Explain the text.\nWrite in English.",
        prompt: "Keep it short.\n{{selection}}",
      },
      { before: "Keep it short.", after: "Keep it short." },
    ],
  ])("shows %s", (_, change, words) => {
    expect(actionVersionChanges({ ...explain, ...change }, explain)).toEqual([
      { kind: "changed", what: "instructions", ...words },
    ])
  })

  it("tells of another order and another look, which no words show", () => {
    const [first, second] = explain.outputSchema
    expect(
      actionVersionChanges(
        { ...explain, outputSchema: [second!, first!], layout: "<b>{{ Origin }}</b>" },
        explain,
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
    expect(actionVersionChanges(explain, undefined)).toEqual([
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
