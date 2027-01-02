import type { ActionDefinition } from "../action-version"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { analyzeLayout, lintLayout } from "@read-frog/layout-engine/editor"
import { DEFAULT_LAYOUT } from "@read-frog/layout-engine/presets"
import { describe, expect, it } from "vitest"
import {
  createDefaultDictionaryAction,
  createDefaultImproveWritingAction,
  createDefaultSentenceAnalysisAction,
  createDefaultSentenceAnalysisWordsAction,
} from "@/utils/constants/config"
import { buildSentenceAnalysisWordsActionLayout } from "@/utils/constants/custom-action-templates"
import { CUSTOM_ACTION_LAYOUT_HOST } from "@/utils/layout-host/host"
import { isAnnotationField } from "@/utils/layout-host/slots"
import { applyActionDraft, describeAction } from "../action-draft"
import { describeCard, isNamedIn, isSameLook, partsNotShown, readCardSlots } from "../action-look"
import { toActionDefinition } from "../action-version"
import savedCards from "./saved-cards.json"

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

/** The action after one draft upon the other, as versions of a chat are made. */
function drafts(base: ActionDefinition, ...changes: Record<string, unknown>[]): ActionDefinition {
  const history = [base]
  for (const args of changes) {
    const result = applyActionDraft(history[0]!, args, history.slice(1))
    if (!result.ok) throw new Error(result.problems.join("\n"))
    history.unshift(result.action)
  }
  return history[0]!
}

const names = ({ outputSchema }: ActionDefinition) => outputSchema.map((field) => field.name)
const remove = (...parts: string[]) => ({ parts: parts.map((name) => ({ name, remove: true })) })
const bringBack = (...parts: string[]) => ({ parts: parts.map((name) => ({ name })) })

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

  it("leaves them to the last space when nobody asked for a change of them", () => {
    const own = { ...explain, systemPrompt: "Explain the text. \n" }
    const withExample = { parts: [{ name: "Example", description: "A sentence with it." }] }
    expect(draft(own, withExample).systemPrompt).toBe(own.systemPrompt)
    expect(draft(own, { edits: [{ find: "", replace: "Be brief." }] }).systemPrompt).toBe(
      "Explain the text. \nBe brief.",
    )
  })

  it("leaves the white space around a text as it is when the edit has it around both", () => {
    const edit = (find: string, replace: string) => ({ edits: [{ find, replace }] })
    const french = draft(explain, edit("Write in English.\n", "Write in French.\n"))
    expect(french.systemPrompt).toBe("Explain the text.\nWrite in French.\nKeep it short.")
    expect(draft(french, edit(" French", " English"))).toEqual(explain)
    // What only the new text has is part of it.
    expect(draft(explain, edit("Write in English.", "Write in English.\n")).systemPrompt).toBe(
      "Explain the text.\nWrite in English.\n\nKeep it short.",
    )
  })

  it("adds no rule that is there already, line for line", () => {
    const add = (replace: string) =>
      draft(explain, { edits: [{ find: "", replace }] }).systemPrompt.slice(
        explain.systemPrompt.length,
      )
    expect(add("Write in English.\nKeep it short.")).toBe("")
    expect(add("Keep it")).toBe("\nKeep it")
    expect(add("Keep it short.\nBe kind.")).toBe("\nKeep it short.\nBe kind.")
  })

  it("takes a whole rule out with its line, and part of one without", () => {
    const cut = (find: string) => draft(explain, { edits: [{ find, replace: "" }] }).systemPrompt
    expect(cut("Explain the text.")).toBe("Write in English.\nKeep it short.")
    expect(cut("Write in English.")).toBe("Explain the text.\nKeep it short.")
    expect(cut("Keep it short.")).toBe("Explain the text.\nWrite in English.")
    expect(cut("in English.")).toBe("Explain the text.\nWrite \nKeep it short.")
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

  it("takes a part that only the last version had for one that is out already", () => {
    const last = draft(explain, { parts: [{ name: "Origin", new_name: "History" }] })
    const startedOver = applyActionDraft(explain, { ...remove("History"), name: "Meaning" }, [last])
    expect(startedOver).toMatchObject({ ok: true, action: { ...explain, name: "Meaning" } })
    // On from the last version, a name it has no more is a slip.
    expect(applyActionDraft(last, remove("Origin"), [last, explain])).toMatchObject({ ok: false })
  })

  it("knows a part by the name it had, when the same call gives that name to another", () => {
    const originIsExplanation = { name: "Explanation", new_name: "Origin" }
    const [explanation, origin] = explain.outputSchema
    expect(
      draft(explain, { parts: [originIsExplanation, { name: "Origin", remove: true }] })
        .outputSchema,
    ).toEqual([{ ...explanation, name: "Origin" }])
    expect(
      draft(explain, { parts: [originIsExplanation, { name: "Origin", new_name: "Explanation" }] })
        .outputSchema,
    ).toEqual([
      { ...explanation, name: "Origin" },
      { ...origin, name: "Explanation" },
    ])
    const note = { name: "Note", description: "A note.", after: "Origin" }
    const swap = [originIsExplanation, note, { name: "Origin", new_name: "Explanation" }]
    expect(names(draft(explain, { parts: swap }))).toEqual(["Origin", "Explanation", "Note"])
  })

  it("never have one name, also when each has had it before", () => {
    const rename = (name: string, new_name: string) => ({ parts: [{ name, new_name }] })
    const renamed = [rename("Explanation", "Meaning"), rename("Origin", "Explanation")]
    expect(() => drafts(explain, ...renamed, rename("Meaning", "Explanation"))).toThrow(
      /two parts are named "Explanation"/,
    )
  })

  it("stay numbers and the selected text, which the model is told", () => {
    const level = { ...explain.outputSchema[1]!, name: "Level", type: "number" as const }
    const own = { ...explain, outputSchema: [explain.outputSchema[0]!, level] }
    expect(describeAction(own)).toMatch(/"Level" \(always a number: for words, .* another name\)/)

    const example = { parts: [{ name: "Sentence", description: "An example with the word." }] }
    expect(problems(sentenceAnalysis, example)).toMatch(/is the selected text itself/)
    // Nor is a part that was taken out another one when it comes back.
    expect(() => drafts(sentenceAnalysis, remove("Sentence"), example)).toThrow(
      /is the selected text itself/,
    )
    expect(() =>
      drafts(sentenceAnalysis, remove("Annotations"), {
        parts: [{ name: "Annotations", description: "In words." }],
      }),
    ).toThrow(/has to stay that/)
  })

  // Only Built-in AI has limits on them, and the options page sets none.
  it("may be longer and more than a new one can, when the user's action has such parts", () => {
    const long = { ...explain.outputSchema[0]!, name: "x".repeat(89) }
    const own = {
      ...explain,
      outputSchema: Array.from({ length: 33 }, (_, index) =>
        index === 0 ? long : { ...long, id: `p${index}`, name: `Part ${index}` },
      ),
    }
    expect(draft(own, { name: "Explain it" }).outputSchema).toEqual(own.outputSchema)
    expect(draft(own, remove("Part 1")).outputSchema).toHaveLength(32)

    const added = { parts: [{ name: "y".repeat(89), description: "More." }] }
    expect(problems(own, added)).toMatch(/at most 32 parts/)
    expect(problems(explain, added)).toMatch(/is not a name a part can have/)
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

  const OWN_CARDS = [
    ["dictionary", dictionary],
    ["sentenceAnalysis", sentenceAnalysis],
    ["improveWriting", improveWriting],
  ] as const

  // As people have them saved: layout-engine 0.5 to 0.13 built them.
  it.each(OWN_CARDS)(
    "is known as Read Frog's own when an earlier version built it: %s",
    (card, action) => {
      const layout = savedCards[card]
      const withNewPart = { parts: [{ name: "In plain words", description: "What it says." }] }
      expect(isSameLook({ ...action, layout }, action)).toBe(true)
      const changed = draft({ ...action, layout }, withNewPart)
      expect(changed.layout).not.toBe(DEFAULT_LAYOUT)
      expect(partsNotShown(changed)).toEqual([])
    },
  )

  it.each([
    ["a style", "font-weight:", "font-style:italic;font-weight:"],
    ["a direction", "<p ", '<p dir="rtl" '],
    ["a direction in a style", "font-weight:", "unicode-bidi:plaintext;font-weight:"],
    ["a rule about direction", "</style>", ".mine:dir(rtl){margin:0}\n</style>"],
    [
      "a rule for what ours are for",
      "</style>",
      ".rf-sa-sentence:dir(rtl) .rf-t{color:red}\n</style>",
    ],
  ])("is the user's once they changed %s in it", (_, from, to) => {
    for (const [card, action] of OWN_CARDS) {
      for (const layout of [savedCards[card], action.layout!]) {
        const byHand = layout.replace(from, to)
        expect(byHand).not.toBe(layout)
        expect(draft({ ...action, layout: byHand }, { name: "Another name" }).layout).toBe(byHand)
      }
    }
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
    // As Claude Haiku 5.5 asks for one now and then.
    expect(draft(withTips, { list: true, card: {} }).layout).toBe(DEFAULT_LAYOUT)

    expect(problems(explain, { card: { main: "Explanation" } })).toMatch(/a part in `heading`/)
    expect(problems(explain, { card: { heading: "Phrase", main: "Explanation" } })).toMatch(
      /no part named "Phrase"/,
    )
  })

  it("is left alone when the user designed it, and says which new parts it has no place for", () => {
    const own = { ...explain, layout: '<b title="Tone">{{ ["Explanation"] }}</b> {{-Origin-}}' }
    const changed = draft(own, { parts: [{ name: "Tone", description: "Its tone." }] })
    expect(changed.layout).toBe(own.layout)
    // A word of the design is no place for the part of that name.
    expect(partsNotShown(changed)).toEqual(["Tone"])
    expect(names(draft(changed, { parts: [{ name: "Tone", new_name: "Mood" }] }))).toContain("Mood")
    // It shows the part by its name: renamed, the part would be gone from it.
    expect(problems(own, { parts: [{ name: "Origin", new_name: "History" }] })).toMatch(
      /cannot be renamed here/,
    )
  })

  // Chat neither reads nor writes a layout, so what one calls and the ids it
  // names (a Notebase's, its columns') come through every change but a new look.
  it("leaves a design that reads and saves through Read Frog's functions as it is", () => {
    const notebase = "0b1f6a54-8a3e-4c57-9d1b-2f4e6a7c8d90"
    const layout = `{% assign items = Words | parse_json %}
{% assign me = "vocab.profile" | call: lang: "en" %}
{% assign found = "notebase.find" | call: notebase: "${notebase}", column: "c-word", values: items, show: "c-meaning" %}
{% for item in items %}
  {% assign save = "notebase.add" | action: notebase: "${notebase}", c-word: item.word, c-meaning: item.meaning %}
  <button data-call="{{ save }}" data-call-group="words"></button>
{% endfor %}
<button data-call-all="words"></button>{{ Explanation }}`
    const own: ActionDefinition = {
      ...explain,
      outputSchema: [
        ...explain.outputSchema,
        { id: "w", name: "Words", type: "string", description: "The words, as JSON." },
      ],
      layout,
    }

    const changed = drafts(
      own,
      { instructions: "Explain the text in one line." },
      { parts: [{ name: "Tone", description: "Its tone." }] },
      { parts: [{ name: "Origin", remove: true }] },
      { name: "Explain briefly" },
    )
    expect(changed.layout).toBe(layout)
    // The layout editor finds nothing wrong with its calls: only that the new part has no place.
    expect(
      lintLayout(layout, CUSTOM_ACTION_LAYOUT_HOST, changed.outputSchema).map(
        ({ code, params }) => [code, ...(params ?? [])],
      ),
    ).toEqual([["fieldNotShown", "Tone"]])
    expect(partsNotShown(changed)).toEqual(["Tone"])
    // A part with the name of one of a call's arguments (`values:`) is not
    // taken for one the design shows: it has no place, and may be renamed.
    const withValues: ActionDefinition = {
      ...changed,
      outputSchema: [
        ...changed.outputSchema,
        { id: "v", name: "values", type: "string", description: "What the text holds dear." },
      ],
    }
    expect(partsNotShown(withValues)).toEqual(["Tone", "values"])
    expect(names(draft(withValues, { parts: [{ name: "values", new_name: "Ideals" }] }))).toContain(
      "Ideals",
    )
    // Only a ready-made look takes its place, and that is asked for.
    expect(draft(own, { list: true }).layout).toBe(DEFAULT_LAYOUT)
  })

  it.each([
    ["Tips", "<b>{{ Tips }}</b>"],
    ["Tips", "{%- if Tips != blank -%}<b>…</b>{%- endif -%}"],
    ["Tips", "{{ Origin | default: Tips }}"],
    ["Part of speech", "{{ ['Part of speech'] | upcase }}"],
    ['The "why", 100%', '{{ ["The \\"why\\", 100\\u0025"] }}'],
    ["Tip", "<b>{{ Tips }}</b>"],
    ["例句", "<b>{{ 例句翻译 }}</b>"],
    ["note", '<style>.note { color: red }</style><p class="note">A note: {{ Origin }}</p>'],
    ["name", "{% for f in ctx.other %}{{ f.name }}{% endfor %}"],
    // A word before a colon is a filter's or one of its arguments' names, as
    // those of the functions a layout calls: no part is read there.
    ["word", '{% assign save = "maimemo.add" | action: notepad: "p", word: item.text %}'],
    ["values", '{% assign found = "notebase.find" | call: notebase: "n", values: Tips %}'],
    ["Tips", '{% assign found = "notebase.find" | call: notebase: "n", values: Tips %}'],
    ["default", "{{ Origin | default: Tips }}"],
  ])("shows %j where the layout engine finds it: %s", (name, layout) => {
    const isRead = analyzeLayout(layout).refs.some((ref) => ref.name === name)
    expect(isNamedIn(layout, name)).toBe(isRead)
  })

  it("has a part renamed in a list, whatever words the list is written with", () => {
    const parts = ["name", "value", "type", "f", "if"]
    const list = {
      ...explain,
      outputSchema: parts.map((name) => ({ ...explain.outputSchema[0]!, id: name, name })),
    }
    const renamed = draft(list, {
      parts: parts.map((name) => ({ name, new_name: `The ${name}` })),
    })
    expect(names(renamed)).toEqual(parts.map((name) => `The ${name}`))
  })
})

describe("the marks on a card, which are JSON", () => {
  it("can't be put in a place for text", () => {
    const card = { heading: "Improved", main: "Annotations" }
    expect(problems(improveWriting, { card })).toMatch(/"Annotations" is the JSON .*`main`/)
  })

  it.each([
    ["the sentence they are in", dictionary, remove("Sentence")],
    ["the card's main text, which leaves a list", dictionary, remove("Definition")],
    ["the dictionary card", dictionary, { list: true }],
    ["the card of Sentence Analysis", sentenceAnalysis, { list: true }],
    ["the card of Improve Writing", improveWriting, { list: true }],
  ])("go with %s", (_, action, change) => {
    const marks = action.outputSchema.find(isAnnotationField)!
    const result = applyActionDraft(action, change)
    expect(result).toMatchObject({ ok: true, dropped: [marks.name] })
    expect(names((result as { action: ActionDefinition }).action)).not.toContain(marks.name)
  })

  it("stay where the user has them in a list", () => {
    const own = { ...sentenceAnalysis, layout: DEFAULT_LAYOUT }
    expect(names(draft(own, { name: "Sentences" }))).toEqual(names(own))
  })
})

describe("the words of Sentence Analysis (with Vocabulary), which are JSON", () => {
  // The word list reads its field by name, so the card is built for the names the parts have here.
  const named = builtIn(createDefaultSentenceAnalysisWordsAction())
  const withWords: ActionDefinition = {
    ...named,
    layout: buildSentenceAnalysisWordsActionLayout(named.outputSchema) ?? undefined,
  }

  it.each([
    ["a list", { list: true }, DEFAULT_LAYOUT],
    [
      "a list, once the marks its card was made for are gone",
      remove("Annotations"),
      DEFAULT_LAYOUT,
    ],
  ])("go with their card when the action becomes %s", (_, change, layout) => {
    const result = applyActionDraft(withWords, change)
    expect(result).toMatchObject({ ok: true })
    const { action, dropped } = result as { action: ActionDefinition; dropped: string[] }
    expect(action.layout).toBe(layout)
    expect(names(action)).toEqual(["Sentence", "Translation"])
    expect(dropped).toContain("Words")
  })

  it("go when the action becomes a card with places for text", () => {
    const card = draft(withWords, { card: { heading: "Sentence", main: "Translation" } })
    expect(readCardSlots(card.layout)).not.toBeNull()
    expect(names(card)).toEqual(["Sentence", "Translation"])
  })

  it("can't be put in a place for text", () => {
    const card = { heading: "Sentence", main: "Words" }
    expect(problems(withWords, { card })).toMatch(/"Words" is .*JSON.*`main`/)
  })

  it("stay on their card through a change of its other parts, and are listed by their new name", () => {
    const changed = draft(withWords, {
      parts: [
        { name: "Tone", description: "Its tone." },
        { name: "Words", new_name: "Vocabulary" },
      ],
    })
    expect(names(changed)).toEqual(["Sentence", "Annotations", "Translation", "Vocabulary", "Tone"])
    expect(changed.layout).toBe(buildSentenceAnalysisWordsActionLayout(changed.outputSchema))
    expect(partsNotShown(changed)).toEqual([])
  })

  it("come back with the marks, on the card that lists them", () => {
    const again = drafts(withWords, { list: true }, bringBack("Annotations", "Words"))
    expect(names(again)).toEqual(expect.arrayContaining(["Annotations", "Words"]))
    expect(again.layout).toBe(buildSentenceAnalysisWordsActionLayout(again.outputSchema))
  })

  it("stay where the user has them in a list", () => {
    const own = { ...withWords, layout: DEFAULT_LAYOUT }
    expect(names(draft(own, { name: "Sentences" }))).toEqual(names(own))
  })
})

describe("an action after the user takes a change back in the chat", () => {
  it.each([
    ["a part", dictionary, remove("MemoryTips"), bringBack("MemoryTips")],
    ["the sentence, with its marks", dictionary, remove("Sentence"), bringBack("Sentence")],
    ["the card's main text", dictionary, remove("Definition"), bringBack("Definition")],
    [
      "the dictionary card",
      dictionary,
      { list: true },
      {
        card: {
          heading: "Term",
          pronunciation: "Phonetic",
          word_class: "PartOfSpeech",
          level: "Difficulty",
          main: "Definition",
          example: "Sentence",
          example_translation: "SentenceTranslation",
          tips: "MemoryTips",
        },
      },
    ],
    ["the marks", sentenceAnalysis, remove("Annotations"), bringBack("Annotations")],
    ["the card made for marks", improveWriting, { list: true }, bringBack("Annotations")],
  ])("is what it was, with %s", (_, action, change, back) => {
    expect(drafts(action, change)).not.toEqual(action)
    expect(drafts(action, change, back)).toEqual(action)
  })

  it.each([
    ["tips", "MemoryTips"],
    ["example", "Sentence"],
    ["main", "Definition"],
    ["heading", "Term"],
  ])("is what it was, when what stood in the part's place is taken out: %s", (place, part) => {
    const instead = {
      parts: [
        { name: part, remove: true },
        { name: "Origin", description: "Where it comes from." },
      ],
      card: { [place]: "Origin" },
    }
    const back = { parts: [{ name: "Origin", remove: true }, { name: part }] }
    expect(drafts(dictionary, instead, back)).toEqual(dictionary)
    expect(drafts(dictionary, instead, remove("Origin"), bringBack(part))).toEqual(dictionary)
    // The part was only put elsewhere.
    const moved = { parts: instead.parts.slice(1), card: instead.card }
    expect(drafts(dictionary, moved, remove("Origin"))).toEqual(dictionary)
  })

  it.each([
    [["Term", "MemoryTips"]],
    [["MemoryTips", "Term"]],
    [["Definition", "Term"]],
    [["Term", "Definition"]],
  ])("is what it was, when parts went one by one and come back in any order: %s", (parts) => {
    const gone = parts.map((name) => remove(name))
    const back = parts.map((name) => bringBack(name))
    expect(drafts(dictionary, ...gone, ...back)).toEqual(dictionary)
    expect(drafts(dictionary, ...gone, ...back.toReversed())).toEqual(dictionary)
    expect(drafts(dictionary, ...gone, bringBack(...parts))).toEqual(dictionary)
  })

  it("has a part in its place also among those it was never there with", () => {
    const tip = { name: "Tip", description: "A tip." }
    const swapped = draft(explain, { parts: [{ name: "Origin", remove: true }, tip] })
    const longer = draft(swapped, { parts: [{ name: "Level", description: "How hard it is." }] })
    const again = applyActionDraft(explain, bringBack("Level", "Tip"), [longer, swapped, explain])
    expect(again.ok && names(again.action)).toEqual(["Explanation", "Origin", "Tip", "Level"])
  })

  it("has a part where the user last had it, not where it was at first", () => {
    const first = { parts: [{ name: "Origin", after: "" }] }
    const back = drafts(explain, first, remove("Origin"), bringBack("Origin"))
    expect(names(back)).toEqual(["Origin", "Explanation"])
  })

  it("is the list the user had when it starts over from there, whatever cards it was since", () => {
    const card = draft(explain, { card: { heading: "Origin", main: "Explanation" } })
    const swapped = draft(card, {
      parts: [
        { name: "Explanation", remove: true },
        { name: "In short", description: "In a word." },
      ],
      card: { main: "In short" },
    })
    for (const last of [draft(card, remove("Explanation")), swapped]) {
      const again = applyActionDraft(explain, {}, [last, card, explain])
      expect(again).toMatchObject({ ok: true, action: explain })
    }
  })

  it("has the part as it last was, or as the model writes it now", () => {
    const shorter = { parts: [{ name: "Origin", description: "In a word." }] }
    const [explanation, origin] = explain.outputSchema
    expect(drafts(explain, shorter, remove("Origin"), bringBack("origin")).outputSchema).toEqual([
      explanation,
      { ...origin, description: "In a word." },
    ])
    const longer = { parts: [{ name: "Origin", description: "At length.", after: "" }] }
    expect(drafts(explain, remove("Origin"), longer).outputSchema).toEqual([
      { ...origin, description: "At length." },
      explanation,
    ])
  })

  it("does not have what the user took out besides", () => {
    // The marks were taken out alone, before the sentence was.
    const unmarked = names(dictionary).filter((name) => name !== "SentenceTerm")
    const change = [{ name: "Words" }, remove("SentenceTerm")]
    expect(names(drafts(dictionary, ...change))).toEqual(unmarked)
    expect(names(drafts(dictionary, ...change, remove("Sentence"), bringBack("Sentence")))).toEqual(
      unmarked,
    )
    // The list was asked for, before its main text was taken out.
    const list = [{ list: true }, remove("Definition"), bringBack("Definition")]
    expect(drafts(dictionary, ...list).layout).toBe(DEFAULT_LAYOUT)
    // The marks have no name to come back under.
    const renamed = { parts: [{ name: "SentenceTranslation", new_name: "SentenceTerm" }] }
    const card = { card: { heading: "Term", main: "Definition", example: "Sentence" } }
    expect(names(drafts(dictionary, { list: true }, renamed, card)).toSorted()).toEqual(
      names(dictionary)
        .filter((name) => name !== "SentenceTranslation")
        .toSorted(),
    )
  })
})
