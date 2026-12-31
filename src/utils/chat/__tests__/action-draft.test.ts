import type { ActionDefinition } from "../action-version"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { DEFAULT_LAYOUT } from "@read-frog/layout-engine/presets"
import { describe, expect, it } from "vitest"
import {
  createDefaultDictionaryAction,
  createDefaultImproveWritingAction,
  createDefaultSentenceAnalysisAction,
} from "@/utils/constants/config"
import { applyActionDraft, describeAction } from "../action-draft"
import { describeCard, isSameLook, partsNotShown, readCardSlots } from "../action-look"
import { toActionDefinition } from "../action-version"

/** One of Read Frog's own actions, its parts named by the end of their texts' keys: "Term". */
function builtIn(action: SelectionToolbarCustomAction): ActionDefinition {
  return {
    ...toActionDefinition(action),
    prompt: "{{selection}}",
    outputSchema: action.outputSchema.map((field) => ({
      ...field,
      name: field.name.replace(/^.*\.field/, ""),
    })),
  }
}

const dictionary = builtIn(createDefaultDictionaryAction())
const sentenceAnalysis = builtIn(createDefaultSentenceAnalysisAction())
const improveWriting = builtIn(createDefaultImproveWritingAction())

const explain: ActionDefinition = {
  id: "explain",
  name: "Explain",
  icon: "tabler:star",
  systemPrompt: "Explain the text.\nWrite in English.\nKeep it short.",
  prompt: "{{selection}}",
  outputSchema: [
    { id: "a", name: "Explanation", type: "string", description: "What it means." },
    { id: "b", name: "Origin", type: "string", description: "Where it comes from." },
  ],
  layout: DEFAULT_LAYOUT,
}

function draft(base: ActionDefinition, args: Record<string, unknown>): ActionDefinition {
  const result = applyActionDraft(base, args)
  if (!result.ok) throw new Error(result.problems.join("\n"))
  return result.action
}

function problems(base: ActionDefinition, args: Record<string, unknown>): string {
  const result = applyActionDraft(base, args)
  if (result.ok) throw new Error("The changes were made")
  return result.problems.join("\n")
}

const names = ({ outputSchema }: ActionDefinition) => outputSchema.map((field) => field.name)

describe("an action's instructions, as Chat's model changes them", () => {
  it("changes the one place an edit names, and nothing else of the action", () => {
    expect(
      draft(explain, {
        edits: [
          { find: "Write in English.", replace: "Write in French." },
          { find: "", replace: "Never use jargon." },
        ],
      }),
    ).toEqual({
      ...explain,
      systemPrompt: "Explain the text.\nWrite in French.\nKeep it short.\nNever use jargon.",
    })
  })

  it("makes no change for text that is not there, or is there twice", () => {
    expect(problems(explain, { edits: [{ find: "Write in German.", replace: "" }] })).toMatch(
      /not in the instructions/,
    )
    expect(problems(explain, { edits: [{ find: "it", replace: "that" }] })).toMatch(/2 times/)
    // A part's description is changed with the part.
    expect(problems(explain, { edits: [{ find: "What it means.", replace: "" }] })).toMatch(
      /description of the part "Explanation"/,
    )
  })

  it("finds a long passage the model copied with a slip", () => {
    const rule =
      "2. Tips: write each on a line of its own, starting with its kind and a colon, and leave out a kind that does not help the reader to remember the word."
    const long = { ...explain, systemPrompt: `1. Explain the text.\n${rule}\n3. Keep it short.` }
    const slip = rule.replace("and a colon", "and colon")

    expect(draft(long, { edits: [{ find: slip, replace: "2. No tips." }] }).systemPrompt).toBe(
      "1. Explain the text.\n2. No tips.\n3. Keep it short.",
    )
    // Text of another length between the same ends is another passage.
    const other = `${rule.slice(0, 60)} … ${"and so on ".repeat(12)}${rule.slice(-50)}`
    expect(problems(long, { edits: [{ find: other, replace: "" }] })).toMatch(
      /not in the instructions/,
    )
  })

  it("takes only the tokens there are, leaving alone those the action has had", () => {
    const withToken = (token: string) => ({ edits: [{ find: "", replace: `Use ${token}.` }] })
    expect(problems(explain, withToken("{{language}}"))).toMatch(/There is no \{\{language\}\}/)
    expect(draft(explain, withToken("{{targetLanguage}}")).systemPrompt).toContain(
      "{{targetLanguage}}",
    )
    // A cloze is what the action writes, not a token.
    expect(draft(explain, withToken("{{c1::the word}}")).systemPrompt).toContain("{{c1::the word}}")

    const own = { ...explain, systemPrompt: "Explain {{myOwn}}." }
    expect(draft(own, { name: "Explain it" }).systemPrompt).toBe("Explain {{myOwn}}.")
  })

  it("keeps the action reading the selected text", () => {
    const deaf = { edits: [{ find: "{{selection}}", replace: "Say hello." }] }
    expect(problems(explain, deaf)).toMatch(/keep \{\{selection\}\}/)
    // One that never read it is as the user wants it.
    const page = { ...explain, prompt: "Summarize {{webTitle}}." }
    expect(draft(page, { name: "Page" }).prompt).toBe("Summarize {{webTitle}}.")
  })
})

describe("the parts of an action's answer, as Chat's model changes them", () => {
  it("adds, renames, moves and removes parts, keeping the ids of those that stay", () => {
    const { outputSchema } = draft(explain, {
      parts: [
        { name: "origin", new_name: "History", after: "" },
        { name: "Example", description: "A sentence with it.", after: "History" },
      ],
    })
    expect(outputSchema).toEqual([
      { ...explain.outputSchema[1], name: "History" },
      {
        id: expect.any(String),
        name: "Example",
        type: "string",
        description: "A sentence with it.",
      },
      explain.outputSchema[0],
    ])
    expect(names(draft(explain, { parts: [{ name: "Origin", remove: true }] }))).toEqual([
      "Explanation",
    ])
  })

  it("says what is wrong with parts the action can't have", () => {
    const part = (change: Record<string, unknown>) => problems(explain, { parts: [change] })
    expect(part({ name: "Tone" })).toMatch(/needs a `description`/)
    expect(part({ name: "Tone", remove: true })).toMatch(/no part named "Tone" to remove/)
    expect(part({ name: "Origin", new_name: "Explanation" })).toMatch(/two parts are named/)
    expect(part({ name: "Tone", description: "Its tone.", after: "Usage" })).toMatch(
      /no part named "Usage"/,
    )
    expect(
      problems(explain, {
        parts: explain.outputSchema.map(({ name }) => ({ name, remove: true })),
      }),
    ).toMatch(/at least one part/)
  })

  it("leaves the marks a card draws as the JSON they are", () => {
    expect(
      problems(sentenceAnalysis, { parts: [{ name: "Annotations", description: "In words." }] }),
    ).toMatch(/has to stay that/)
    expect(describeAction(sentenceAnalysis)).toMatch(/"Annotations" \(JSON the card draws/)
  })
})

describe("an action's card after a change of its parts", () => {
  it("is Read Frog's own card for its actions, which shows all of their parts", () => {
    expect(readCardSlots(dictionary.layout)).not.toBeNull()
    for (const action of [dictionary, sentenceAnalysis, improveWriting]) {
      expect(partsNotShown(action)).toEqual([])
    }
  })

  it("stays the dictionary card, without the part that is gone and with the new one", () => {
    const changed = draft(dictionary, {
      parts: [
        { name: "MemoryTips", remove: true },
        { name: "Gender", description: "Its gender.", after: "PartOfSpeech" },
      ],
    })
    expect(readCardSlots(changed.layout)).not.toBeNull()
    expect(partsNotShown(changed)).toEqual([])
    expect(describeCard(dictionary)).toContain('"MemoryTips" in tips')
    expect(describeCard(changed)).not.toContain("MemoryTips")
    expect(describeCard(changed)).toMatch(/then .*"Gender".*, each under its name/)
    // The same card, as far as the user can tell.
    expect(isSameLook(dictionary, changed)).toBe(true)
  })

  it("is a list once the marks it was made for are gone", () => {
    const { layout } = draft(sentenceAnalysis, {
      parts: [
        { name: "Annotations", remove: true },
        { name: "In plain words", description: "What it says." },
      ],
    })
    expect(layout).toBe(DEFAULT_LAYOUT)
  })

  it("is a card or a list as the user asks, with each part in the place the model gives it", () => {
    const card = draft(explain, {
      parts: [{ name: "Phrase", description: "The phrase." }],
      card: { heading: "Phrase", main: "Explanation" },
    })
    expect(describeCard(card)).toBe(
      'card: "Phrase" in heading, "Explanation" in main; then "Origin", each under its name',
    )
    expect(isSameLook(explain, card)).toBe(false)

    // What it does not name stays in its place.
    const withTips = draft(card, {
      parts: [{ name: "Tip", description: "A tip." }],
      card: { tips: "Tip" },
    })
    expect(describeCard(withTips)).toBe(
      'card: "Phrase" in heading, "Explanation" in main, "Tip" in tips; then "Origin", each under its name',
    )
    expect(draft(withTips, { list: true }).layout).toBe(DEFAULT_LAYOUT)

    expect(problems(explain, { card: { main: "Explanation" } })).toMatch(/a part in `heading`/)
    expect(problems(explain, { card: { heading: "Phrase", main: "Explanation" } })).toMatch(
      /no part named "Phrase"/,
    )
  })

  it("is left alone when the user designed it, and says which new parts it has no place for", () => {
    const own = { ...explain, layout: '<b>{{ ctx.value["Explanation"] }}</b> {{ value.Origin }}' }
    const changed = draft(own, { parts: [{ name: "Tone", description: "Its tone." }] })
    expect(changed.layout).toBe(own.layout)
    expect(partsNotShown(changed)).toEqual(["Tone"])
    // It shows the part by its name: renamed, the part would be gone from it.
    expect(problems(own, { parts: [{ name: "Origin", new_name: "History" }] })).toMatch(
      /cannot be renamed here/,
    )
  })
})
