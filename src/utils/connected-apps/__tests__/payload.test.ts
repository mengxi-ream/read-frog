import type { ConnectedAppStates } from "../action-settings"
import type { SelectionToolbarCustomActionOutputField } from "@/types/config/selection-toolbar"
import { describe, expect, it } from "vitest"
import { ANKI_ORIGIN_FIELD_ID } from "@/types/config/connected-apps"
import {
  canSaveToConnectedApp,
  createDefaultAnkiSettings,
  getAnkiSetupProblem,
  getAnkiSourceFieldName,
  getEffectiveSaveDestination,
  getMaimemoWordFieldChoices,
  getUndecidedAnkiFieldIds,
  getValidAnkiMappings,
  matchAnkiFieldsByName,
  pickDefaultMaimemoNotepad,
  withConnectedAppTurnedOff,
  withUndecidedAnkiFieldsSkipped,
} from "../action-settings"
import { buildAnkiSavePayload, buildMaimemoSavePayload } from "../payload"

function field(id: string, name: string): SelectionToolbarCustomActionOutputField {
  return { id, name, type: "string", description: "" }
}

const dictionary = {
  outputSchema: [
    field("default-dictionary-term", "Term"),
    field("default-dictionary-definition", "Definition"),
    field("default-dictionary-context", "Sentence"),
    field("default-dictionary-context-term", "Sentence term"),
  ],
}

// Sentence Analysis (with Vocabulary): its marks and its words are JSON.
const sentenceWithWords = {
  outputSchema: [
    field("default-sentence-analysis-sentence", "Sentence"),
    field("default-sentence-analysis-annotations", "Annotations"),
    field("default-sentence-analysis-translation", "Translation"),
    field("default-sentence-analysis-words", "Words"),
  ],
}

const names = {
  deckName: "Read Frog",
  modelName: "Read Frog · Dictionary",
  originFieldName: "Source",
}

const origin = { kind: "webpage" as const, url: "https://a.example/post", title: "A post" }

describe("default Anki settings", () => {
  it("gives every field but the annotations a field of its own, and one for the source", () => {
    expect(createDefaultAnkiSettings(dictionary, names)).toEqual({
      enabled: true,
      deckName: "Read Frog",
      modelName: "Read Frog · Dictionary",
      createdModelFields: ["Term", "Definition", "Sentence", "Source"],
      mappings: [
        { fieldId: "default-dictionary-term", ankiField: "Term" },
        { fieldId: "default-dictionary-definition", ankiField: "Definition" },
        { fieldId: "default-dictionary-context", ankiField: "Sentence" },
        { fieldId: ANKI_ORIGIN_FIELD_ID, ankiField: "Source" },
      ],
      skippedFieldIds: ["default-dictionary-context-term"],
    })
  })

  it("leaves out the annotations of Sentence Analysis and Improve Writing too", () => {
    const settings = createDefaultAnkiSettings(
      {
        outputSchema: [
          field("default-sentence-analysis-annotations", "Notes"),
          field("default-sentence-analysis-translation", "Translation"),
          field("improve-writing-annotations", "Edits"),
        ],
      },
      names,
    )
    expect(settings.createdModelFields).toEqual(["Translation", "Source"])
    expect(settings.skippedFieldIds).toEqual([
      "default-sentence-analysis-annotations",
      "improve-writing-annotations",
    ])
  })

  it("leaves out the words of Sentence Analysis (with Vocabulary), JSON as well", () => {
    const settings = createDefaultAnkiSettings(sentenceWithWords, names)
    expect(settings.createdModelFields).toEqual(["Sentence", "Translation", "Source"])
    expect(settings.mappings.map((mapping) => mapping.fieldId)).toEqual([
      "default-sentence-analysis-sentence",
      "default-sentence-analysis-translation",
      ANKI_ORIGIN_FIELD_ID,
    ])
    expect(settings.skippedFieldIds).toEqual([
      "default-sentence-analysis-annotations",
      "default-sentence-analysis-words",
    ])
    expect(getUndecidedAnkiFieldIds(sentenceWithWords, settings)).toEqual([])
  })

  it("calls a field the action gained since undecided", () => {
    const settings = createDefaultAnkiSettings(dictionary, names)
    const grown = { outputSchema: [...dictionary.outputSchema, field("synonyms", "Synonyms")] }

    expect(getUndecidedAnkiFieldIds(dictionary, settings)).toEqual([])
    expect(getUndecidedAnkiFieldIds(grown, settings)).toEqual(["synonyms"])
  })
})

describe("a note type of the reader's own", () => {
  it("takes each field into its namesake, whatever the case", () => {
    expect(matchAnkiFieldsByName(dictionary, "Source", ["term", "SENTENCE", "Source"])).toEqual({
      mappings: [
        { fieldId: "default-dictionary-term", ankiField: "term" },
        { fieldId: "default-dictionary-context", ankiField: "SENTENCE" },
        { fieldId: ANKI_ORIGIN_FIELD_ID, ankiField: "Source" },
      ],
      skippedFieldIds: ["default-dictionary-context-term"],
    })
  })

  it("leaves out the JSON that has no namesake, and the other fields undecided", () => {
    const settings = {
      enabled: true,
      deckName: "Default",
      modelName: "Basic",
      ...matchAnkiFieldsByName(sentenceWithWords, "Source", ["Front", "Back"]),
    }
    expect(settings.mappings).toEqual([])
    expect(settings.skippedFieldIds).toEqual([
      "default-sentence-analysis-annotations",
      "default-sentence-analysis-words",
    ])
    expect(getUndecidedAnkiFieldIds(sentenceWithWords, settings)).toEqual([
      "default-sentence-analysis-sentence",
      "default-sentence-analysis-translation",
      ANKI_ORIGIN_FIELD_ID,
    ])
  })

  // What the words field is called in a UI language (単語, 단어, Từ mới) is
  // what note types there call the field for the word itself: a namesake is
  // no field made for the list.
  const wordsIn = (name: string) => ({
    outputSchema: sentenceWithWords.outputSchema.map((output) =>
      output.id === "default-sentence-analysis-words" ? field(output.id, name) : output,
    ),
  })

  it.each([
    ["English", "Words", ["Words", "Meaning", "Example"]],
    ["Japanese", "単語", ["単語", "意味", "例文"]],
    ["Korean", "단어", ["단어", "뜻", "예문"]],
    ["Vietnamese", "Từ mới", ["Từ mới", "Nghĩa", "Ví dụ"]],
  ])(
    "saves a card's marks into a field the reader named after them, a list of words into none (%s)",
    (_, wordsName, noteType) => {
      expect(
        matchAnkiFieldsByName(wordsIn(wordsName), "Source", [...noteType, "annotations"]),
      ).toEqual({
        mappings: [{ fieldId: "default-sentence-analysis-annotations", ankiField: "annotations" }],
        skippedFieldIds: ["default-sentence-analysis-words"],
      })
    },
  )

  it("still saves a list of words where the reader puts it", () => {
    const action = wordsIn("単語")
    const noteType = ["単語", "意味", "例文"]
    const picked = { fieldId: "default-sentence-analysis-words", ankiField: "単語" }
    const settings = {
      enabled: true,
      deckName: "Default",
      modelName: "語彙",
      mappings: [picked],
    }

    expect(getValidAnkiMappings(action, settings, noteType)).toEqual([picked])
    expect(getUndecidedAnkiFieldIds(action, settings)).not.toContain(picked.fieldId)
  })
})

describe("the field Maimemo takes the word from", () => {
  const ids = (fields: ReadonlyArray<{ id: string }>) => fields.map(({ id }) => id)

  it("can be any but a list of words, which is no word", () => {
    expect(ids(getMaimemoWordFieldChoices(sentenceWithWords))).toEqual([
      "default-sentence-analysis-sentence",
      "default-sentence-analysis-annotations",
      "default-sentence-analysis-translation",
    ])
    expect(ids(getMaimemoWordFieldChoices(dictionary))).toEqual(ids(dictionary.outputSchema))
  })

  it("still lists a list of words the reader picked before", () => {
    expect(
      ids(getMaimemoWordFieldChoices(sentenceWithWords, "default-sentence-analysis-words")),
    ).toEqual(ids(sentenceWithWords.outputSchema))
  })
})

describe("what stops notes reaching Anki as expected", () => {
  // Anki's own Basic note type: the action's fields share no name with its fields.
  const basic = { enabled: true, deckName: "Default", modelName: "Basic", mappings: [] }

  it("says nothing when every field is placed or left out", () => {
    expect(
      getAnkiSetupProblem(dictionary, createDefaultAnkiSettings(dictionary, names), null),
    ).toBe(null)
  })

  it("names the first field nothing goes into, once Anki has told the note type's fields", () => {
    expect(getAnkiSetupProblem(dictionary, basic, ["Front", "Back"])).toEqual({
      kind: "first_field_empty",
      firstField: "Front",
    })
    // Fields decided, but none into Front: every note would still be refused.
    const intoBack = {
      ...basic,
      mappings: [{ fieldId: "default-dictionary-term", ankiField: "Back" }],
      skippedFieldIds: getUndecidedAnkiFieldIds(dictionary, {
        ...basic,
        mappings: [{ fieldId: "default-dictionary-term", ankiField: "Back" }],
      }),
    }
    expect(getAnkiSetupProblem(dictionary, intoBack, ["Front", "Back"])).toEqual({
      kind: "first_field_empty",
      firstField: "Front",
    })
  })

  it("knows only an action that places nothing fails, until Anki tells the fields", () => {
    expect(getAnkiSetupProblem(dictionary, basic, null)).toEqual({
      kind: "first_field_empty",
      firstField: null,
    })
    const intoBack = {
      ...basic,
      mappings: [{ fieldId: "default-dictionary-term", ankiField: "Back" }],
    }
    expect(getAnkiSetupProblem(dictionary, intoBack, null)).toMatchObject({ kind: "undecided" })
  })

  it("lists the fields notes are saved without", () => {
    const settings = createDefaultAnkiSettings(dictionary, names)
    const grown = { outputSchema: [...dictionary.outputSchema, field("synonyms", "Synonyms")] }

    expect(getAnkiSetupProblem(grown, settings, null)).toEqual({
      kind: "undecided",
      fieldIds: ["synonyms"],
    })
    expect(getAnkiSourceFieldName(grown, "synonyms", "Source")).toBe("Synonyms")
    expect(getAnkiSourceFieldName(grown, ANKI_ORIGIN_FIELD_ID, "Source")).toBe("Source")
  })

  it("leaves out the undecided fields when asked, keeping the ones already left out", () => {
    const settings = createDefaultAnkiSettings(dictionary, names)
    const grown = { outputSchema: [...dictionary.outputSchema, field("synonyms", "Synonyms")] }

    const skipped = withUndecidedAnkiFieldsSkipped(grown, settings)

    expect(skipped.skippedFieldIds).toEqual(["default-dictionary-context-term", "synonyms"])
    expect(getAnkiSetupProblem(grown, skipped, null)).toBe(null)
    expect(withUndecidedAnkiFieldsSkipped(dictionary, settings)).toBe(settings)
  })
})

describe("buildAnkiSavePayload", () => {
  it("fills each field from its mapping, escaped, with the source linked", () => {
    const settings = createDefaultAnkiSettings(dictionary, names)

    expect(
      buildAnkiSavePayload(
        dictionary,
        settings,
        [{ Term: "serendipity", Definition: "luck\n<good>", Sentence: "", "Sentence term": "[]" }],
        origin,
      ),
    ).toEqual({
      app: "anki",
      deckName: "Read Frog",
      modelName: "Read Frog · Dictionary",
      createModelFields: ["Term", "Definition", "Sentence", "Source"],
      requiredFields: ["Term", "Definition", "Sentence", "Source"],
      notes: [
        {
          fields: {
            Term: "serendipity",
            Definition: "luck<br>&lt;good&gt;",
            Sentence: "",
            Source: '<a href="https://a.example/post">A post</a>',
          },
        },
      ],
    })
  })

  it("joins the fields mapped into one note type field, in the action's order", () => {
    const settings = {
      enabled: true,
      deckName: "Mine",
      modelName: "Basic",
      mappings: [
        { fieldId: ANKI_ORIGIN_FIELD_ID, ankiField: "Back" },
        { fieldId: "default-dictionary-context", ankiField: "Back" },
        { fieldId: "default-dictionary-definition", ankiField: "Back" },
        { fieldId: "default-dictionary-term", ankiField: "Front" },
        { fieldId: "deleted-field", ankiField: "Back" },
      ],
      skippedFieldIds: ["default-dictionary-context-term"],
    }

    const payload = buildAnkiSavePayload(
      dictionary,
      settings,
      [{ Term: "serendipity", Definition: "luck", Sentence: "What luck." }],
      origin,
    )

    expect(payload.createModelFields).toBeUndefined()
    expect(payload.requiredFields).toEqual(["Front", "Back"])
    expect(payload.notes[0]!.fields).toEqual({
      Front: "serendipity",
      Back: 'luck<br>What luck.<br><a href="https://a.example/post">A post</a>',
    })
  })
})

describe("buildMaimemoSavePayload", () => {
  it("takes the term field's word from each result, once, and says which results hold it", () => {
    expect(
      buildMaimemoSavePayload(
        dictionary,
        { enabled: true, notepadId: "np1", notepadTitle: "Read Frog" },
        "np1",
        [{ Term: " apple " }, { Term: "apple" }, { Term: "" }, { Term: "pear" }],
      ),
    ).toEqual({
      payload: { app: "maimemo", notepadId: "np1", words: ["apple", "pear"] },
      resultIndexes: [[0, 1], [3]],
    })
  })

  it("takes the field the reader picked", () => {
    const action = { outputSchema: [field("a", "Phrase"), field("b", "Notes")] }
    expect(
      buildMaimemoSavePayload(
        action,
        { enabled: true, notepadId: "np1", notepadTitle: "N", wordFieldId: "a" },
        "np1",
        [{ Phrase: "look up", Notes: "x" }],
      ).payload.words,
    ).toEqual(["look up"])
  })
})

describe("where the save button saves", () => {
  const connected: ConnectedAppStates = { anki: true, maimemo: false }
  const action = {
    ...dictionary,
    saveDestination: "anki" as const,
    anki: createDefaultAnkiSettings(dictionary, names),
    maimemo: { enabled: true, notepadId: "np1", notepadTitle: "Read Frog" },
  }

  it("is the default destination while the action can save there", () => {
    expect(getEffectiveSaveDestination(connected, action)).toBe("anki")
  })

  it("is the Notebase once the app is disconnected or turned off for the action", () => {
    expect(getEffectiveSaveDestination({ ...connected, anki: false }, action)).toBe("notebase")
    expect(getEffectiveSaveDestination(connected, withConnectedAppTurnedOff(action, "anki"))).toBe(
      "notebase",
    )
  })

  it("needs the account's Maimemo connection, a notepad and a word field for Maimemo", () => {
    expect(canSaveToConnectedApp(connected, action, "maimemo")).toBe(false)
    const withMaimemo = { ...connected, maimemo: true }
    expect(canSaveToConnectedApp(withMaimemo, action, "maimemo")).toBe(true)
    expect(
      canSaveToConnectedApp(withMaimemo, { ...action, outputSchema: [field("x", "X")] }, "maimemo"),
    ).toBe(false)
  })

  // As the settings were before notepads were kept by id, or after Maimemo made no more.
  it("sends a Maimemo default back to the Notebase while no notepad is picked", () => {
    const unpicked = {
      ...action,
      saveDestination: "maimemo" as const,
      maimemo: { enabled: true, notepadTitle: "Read Frog" },
    }
    const withMaimemo = { ...connected, maimemo: true }
    expect(canSaveToConnectedApp(withMaimemo, unpicked, "maimemo")).toBe(false)
    expect(getEffectiveSaveDestination(withMaimemo, unpicked)).toBe("notebase")
  })

  it("keeps the settings of an app turned off, and sends its default back to the Notebase", () => {
    const off = withConnectedAppTurnedOff(action, "anki")
    expect(off.saveDestination).toBe("notebase")
    expect(off.anki).toEqual({ ...action.anki, enabled: false })
  })
})

describe("the notepad an action newly turned on for Maimemo gets", () => {
  const notepads = [
    { id: "a", title: "考研词汇" },
    { id: "b", title: "Read Frog" },
    { id: "c", title: "英语生词" },
    { id: "d", title: "Read Frog" },
  ]

  it("is the one another action saves to, the first action's first, while Maimemo has it", () => {
    expect(pickDefaultMaimemoNotepad(notepads, ["gone", "c", "a"], "Read Frog")).toEqual({
      id: "c",
      title: "英语生词",
    })
  })

  it("is else the first one with the default title, and none to make one", () => {
    expect(pickDefaultMaimemoNotepad(notepads, ["gone"], "Read Frog")?.id).toBe("b")
    expect(pickDefaultMaimemoNotepad(notepads, [], "陪读蛙")).toBeNull()
  })
})
