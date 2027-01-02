import type { LanguageTag } from "@read-frog/definitions"
import { compileLayout, renderLayoutHtml } from "@read-frog/layout-engine/core"
import { lintLayout } from "@read-frog/layout-engine/editor"
import { describe, expect, it } from "vitest"
import { createDefaultDictionaryAction } from "@/utils/constants/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { buildCustomActionLayoutScope, CUSTOM_ACTION_LAYOUT_HOST } from "../host"
import { buildWordListLayout } from "../words-layout"

// The keys of one item of the words field, as its description asks for them.
const ITEM_KEYS = ["word", "pos", "meaning"]

const SCHEMA = [{ id: "words", name: "New words", type: "string" as const, description: "" }]
const SELECTION = "The ephemeral plane took off."
const SOURCE = buildWordListLayout("New words", "New <words>")

function render(words: string, targetCode: LanguageTag = "en") {
  const compiled = compileLayout(SOURCE)
  if (!compiled.ok) throw compiled.error
  const asked: Array<{ name: string; args: Readonly<Record<string, unknown>> }> = []
  const html = renderLayoutHtml(
    compiled.compiled,
    buildCustomActionLayoutScope({
      outputSchema: SCHEMA,
      value: { "New words": words },
      selection: SELECTION,
      targetCode,
      status: "done",
    }),
    {
      calls: {
        query: () => undefined,
        mutation: (name, args) => {
          asked.push({ name, args })
          return `w${asked.length}`
        },
      },
    },
  )
  return { html, asked }
}

describe("buildWordListLayout", () => {
  it("lints clean against the custom action host", () => {
    expect(lintLayout(SOURCE, CUSTOM_ACTION_LAYOUT_HOST, SCHEMA)).toEqual([])
  })

  it("gives each word a row with a trigger that saves it as the Dictionary saves", () => {
    const { html, asked } = render(
      JSON.stringify([
        { word: "ephemeral", pos: "adj.", meaning: "short-lived" },
        { word: "take off", pos: "v.", meaning: "to leave the ground" },
      ]),
    )

    expect(asked).toEqual([
      {
        name: "action.save",
        args: {
          action: "default-dictionary",
          "default-dictionary-term": "ephemeral",
          "default-dictionary-part-of-speech": "adj.",
          "default-dictionary-definition": "short-lived",
          "default-dictionary-context": SELECTION,
        },
      },
      {
        name: "action.save",
        args: {
          action: "default-dictionary",
          "default-dictionary-term": "take off",
          "default-dictionary-part-of-speech": "v.",
          "default-dictionary-definition": "to leave the ground",
          "default-dictionary-context": SELECTION,
        },
      },
    ])
    expect(html).toContain('<p class="rf-words-title">New &lt;words&gt; <small>· 2</small></p>')
    expect(html).toContain(
      // The checkbox is named after its word, for a screen reader. It names the
      // group as the button does: a reader who takes the buttons out of the
      // rows keeps "save all".
      '<input data-call-pick="w1" data-call-group="rf-words" aria-label="ephemeral"><b dir="auto">ephemeral</b><small dir="auto">adj.</small><span dir="ltr">short-lived</span><button type="button" data-call="w1" data-call-group="rf-words"></button>',
    )
    expect(html).toContain('data-call="w2" data-call-group="rf-words"')
    expect(html.match(/data-call-all="rf-words"/g)).toHaveLength(1)
  })

  // A row cuts what does not fit, and without the direction it would cut the
  // first words of an Arabic meaning, not the last.
  it("gives a meaning the direction of the target language", () => {
    const { html } = render('[{"word":"plane","pos":"n.","meaning":"طائرة"}]', "ar")

    expect(html).toContain('<span dir="rtl">طائرة</span>')
  })

  it("names fields the built-in Dictionary has, by the keys its items are asked for", () => {
    const dictionary = createDefaultDictionaryAction()
    const { asked } = render(
      JSON.stringify([Object.fromEntries(ITEM_KEYS.map((key) => [key, key]))]),
    )
    const { action, ...fields } = asked[0]!.args

    expect(action).toBe(BUILT_IN_DICTIONARY_ACTION_ID)
    expect(dictionary.id).toBe(BUILT_IN_DICTIONARY_ACTION_ID)
    expect(dictionary.outputSchema.map((field) => field.id)).toEqual(
      expect.arrayContaining(Object.keys(fields)),
    )
    // Every key of an item goes somewhere.
    expect(Object.values(fields)).toEqual(expect.arrayContaining(ITEM_KEYS))
  })

  it("lists only the items that name a word, and counts those", () => {
    const { html, asked } = render(
      JSON.stringify([
        { word: "plane" },
        { meaning: "no word" },
        { word: "" },
        { word: "  " },
        "plain text",
      ]),
    )

    expect(asked).toHaveLength(1)
    expect(asked[0]!.args).toEqual({
      action: "default-dictionary",
      "default-dictionary-term": "plane",
      "default-dictionary-context": SELECTION,
    })
    expect(html).toContain("<small>· 1</small>")
    expect(html.match(/class="rf-word"/g)).toHaveLength(1)
  })

  it("shows the words that have arrived while the list is still being written", () => {
    const { html, asked } = render('[{"word":"plane","pos":"n.","meaning":"aircraft"},{"wor')

    expect(asked).toHaveLength(1)
    expect(html.match(/class="rf-word"/g)).toHaveLength(1)
  })

  it.each(["", "[]", "{}", "not a list", '[{"text":"plane"}]'])(
    "shows nothing for a field that holds no word: %j",
    (words) => {
      const { html, asked } = render(words)

      expect(asked).toEqual([])
      expect(html).not.toContain('class="rf-words"')
      expect(html).not.toContain("data-call")
    },
  )
})
