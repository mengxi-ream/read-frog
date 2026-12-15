import type { ConnectedAppsConfig } from "@/types/config/connected-apps"
import type { SelectionToolbarCustomActionOutputField } from "@/types/config/selection-toolbar"
import { describe, expect, it } from "vitest"
import { ANKI_ORIGIN_FIELD_ID } from "@/types/config/connected-apps"
import {
  canSaveToConnectedApp,
  createDefaultAnkiSettings,
  getEffectiveSaveDestination,
  getUndecidedAnkiFieldIds,
  withConnectedAppTurnedOff,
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

  it("calls a field the action gained since undecided", () => {
    const settings = createDefaultAnkiSettings(dictionary, names)
    const grown = { outputSchema: [...dictionary.outputSchema, field("synonyms", "Synonyms")] }

    expect(getUndecidedAnkiFieldIds(dictionary, settings)).toEqual([])
    expect(getUndecidedAnkiFieldIds(grown, settings)).toEqual(["synonyms"])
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
  it("takes the term field's word from each result, once", () => {
    expect(
      buildMaimemoSavePayload(
        dictionary,
        { enabled: true, notepadTitle: "Read Frog" },
        [{ Term: " apple " }, { Term: "apple" }, { Term: "" }, { Term: "pear" }],
        "Saved from Read Frog",
      ),
    ).toEqual({
      app: "maimemo",
      notepadTitle: "Read Frog",
      notepadBrief: "Saved from Read Frog",
      words: ["apple", "pear"],
    })
  })

  it("takes the field the reader picked", () => {
    const action = { outputSchema: [field("a", "Phrase"), field("b", "Notes")] }
    expect(
      buildMaimemoSavePayload(
        action,
        { enabled: true, notepadTitle: "N", wordFieldId: "a" },
        [{ Phrase: "look up", Notes: "x" }],
        "",
      ).words,
    ).toEqual(["look up"])
  })
})

describe("where the save button saves", () => {
  const apps: ConnectedAppsConfig = {
    anki: { connected: true, url: "http://127.0.0.1:8765" },
    maimemo: {},
  }
  const action = {
    ...dictionary,
    saveDestination: "anki" as const,
    anki: createDefaultAnkiSettings(dictionary, names),
    maimemo: { enabled: true, notepadTitle: "Read Frog" },
  }

  it("is the default destination while the action can save there", () => {
    expect(getEffectiveSaveDestination(apps, action)).toBe("anki")
  })

  it("is the Notebase once the app is disconnected or turned off for the action", () => {
    expect(
      getEffectiveSaveDestination({ ...apps, anki: { ...apps.anki, connected: false } }, action),
    ).toBe("notebase")
    expect(getEffectiveSaveDestination(apps, withConnectedAppTurnedOff(action, "anki"))).toBe(
      "notebase",
    )
  })

  it("needs a token and a word field for Maimemo", () => {
    expect(canSaveToConnectedApp(apps, action, "maimemo")).toBe(false)
    const withToken = { ...apps, maimemo: { token: "t" } }
    expect(canSaveToConnectedApp(withToken, action, "maimemo")).toBe(true)
    expect(
      canSaveToConnectedApp(withToken, { ...action, outputSchema: [field("x", "X")] }, "maimemo"),
    ).toBe(false)
  })

  it("keeps the settings of an app turned off, and sends its default back to the Notebase", () => {
    const off = withConnectedAppTurnedOff(action, "anki")
    expect(off.saveDestination).toBe("notebase")
    expect(off.anki).toEqual({ ...action.anki, enabled: false })
  })
})
