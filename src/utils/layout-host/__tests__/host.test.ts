import { compileLayout, renderLayoutHtml } from "@read-frog/layout-engine/core"
import { lintLayout } from "@read-frog/layout-engine/editor"
import { describe, expect, it } from "vitest"
import { MAX_CUSTOM_ACTION_LAYOUT_LENGTH } from "@/types/config/selection-toolbar"
import {
  buildCustomActionLayoutScope,
  createCustomActionLayoutHost,
  CUSTOM_ACTION_LAYOUT_HOST,
} from "../host"

// Saved layouts read these ctx keys: this list may grow, never shrink or be
// reordered.
describe("the custom action layout host", () => {
  it("keeps the ctx keys layouts were written against", () => {
    expect(CUSTOM_ACTION_LAYOUT_HOST.ctxKeys).toEqual([
      "fields",
      "selection",
      "targetLanguage",
      "sentenceAnalysisLabels",
      "improveWritingLabels",
      "targetDir",
      "status",
    ])
  })

  // Saved layouts call these by name, with these arguments: a function or an
  // optional argument may be added, none renamed, removed or made required.
  it("keeps the functions layouts were written against", () => {
    expect(CUSTOM_ACTION_LAYOUT_HOST.functions).toEqual({
      "vocab.profile": { kind: "query", params: ["lang"] },
      "notebase.find": {
        kind: "query",
        params: ["notebase", "values"],
        optional: ["column", "show"],
      },
      "notebase.add": { kind: "mutation", params: ["notebase"], fields: true },
      "action.save": { kind: "mutation", params: ["action"], optional: ["to"], fields: true },
      "anki.add": { kind: "mutation", params: ["deck", "type"], fields: true },
      "maimemo.add": { kind: "mutation", params: ["notepad", "word"] },
    })
  })

  // A layout as a reader writes one: ids as a Notebase has them, and names in
  // the reader's own language.
  it("takes the calls as a layout writes them, ids and names of any script", () => {
    const notebase = "0b1f6a54-8a3e-4c57-9d1b-2f4e6a7c8d90"
    const [word, meaning, sentence] = [
      "3d2c1b0a-1111-4222-8333-444455556666",
      "9a8b7c6d-aaaa-4bbb-8ccc-ddddeeeeffff",
      "example-column",
    ]
    const source = `{% assign items = ["生词"] | parse_json %}
{% assign words = items | map: "word" %}
{% assign me = "vocab.profile" | call: lang: "en" %}
{% assign found = "notebase.find" | call: notebase: "${notebase}", column: "${word}", values: words, show: "${meaning}" %}
{% if me %}你的英语水平：{{ me.level }}{% endif %}
{% for item in items %}
  {% assign old = found | where: "value", item.word | first %}
  {% assign save = "notebase.add" | action: notebase: "${notebase}", ${word}: item.word, ${meaning}: item.meaning, ${sentence}: ctx.selection %}
  {% assign follow = "action.save" | action: action: "default-dictionary", default-dictionary-term: item.word, to: "anki" %}
  {% assign anki = "anki.add" | action: deck: "英语阅读", type: "生词", 单词: item.word, "释义 (中文)": item.meaning %}
  {% assign maimemo = "maimemo.add" | action: notepad: "pad-1", word: item.word %}
  {{ item.word }}{% if old %} 存过：{{ old.show }}{% endif %}
  <button data-call="{{ save }}" data-call-group="words"></button>
  <button data-call="{{ follow }}"></button><button data-call="{{ anki }}"></button><button data-call="{{ maimemo }}"></button>
{% endfor %}
<button data-call-all="words"></button>`
    const outputSchema = [{ id: "w", name: "生词", type: "string" as const, description: "" }]
    expect(lintLayout(source, CUSTOM_ACTION_LAYOUT_HOST, outputSchema)).toEqual([])

    const compiled = compileLayout(source)
    if (!compiled.ok) throw compiled.error
    const asked: Array<[string, Readonly<Record<string, unknown>>]> = []
    const html = renderLayoutHtml(
      compiled.compiled,
      buildCustomActionLayoutScope({
        outputSchema,
        value: { 生词: '[{"word":"ephemeral","meaning":"短暂的"}]' },
        selection: "An ephemeral joy.",
        targetCode: "zh-Hans",
        status: "done",
      }),
      {
        calls: {
          query: (name, args) => {
            asked.push([name, args])
            return name === "vocab.profile"
              ? { level: "B2" }
              : [{ value: "ephemeral", show: "转瞬即逝的" }]
          },
          mutation: (name, args) => {
            asked.push([name, args])
            return `id-${asked.length}`
          },
        },
      },
    )

    expect(asked).toEqual([
      ["vocab.profile", { lang: "en" }],
      ["notebase.find", { notebase, column: word, values: ["ephemeral"], show: meaning }],
      [
        "notebase.add",
        { notebase, [word]: "ephemeral", [meaning]: "短暂的", [sentence]: "An ephemeral joy." },
      ],
      [
        "action.save",
        { action: "default-dictionary", "default-dictionary-term": "ephemeral", to: "anki" },
      ],
      ["anki.add", { deck: "英语阅读", type: "生词", 单词: "ephemeral", "释义 (中文)": "短暂的" }],
      ["maimemo.add", { notepad: "pad-1", word: "ephemeral" }],
    ])
    expect(html).toContain("你的英语水平：B2")
    expect(html).toContain("ephemeral 存过：转瞬即逝的")
    expect(html).toContain('<button data-call="id-3" data-call-group="words"></button>')
  })

  it("keys fields by name and caps layouts at the config schema's length", () => {
    expect(CUSTOM_ACTION_LAYOUT_HOST.scopeKey).toBe("name")
    expect(CUSTOM_ACTION_LAYOUT_HOST.maxSourceLength).toBe(MAX_CUSTOM_ACTION_LAYOUT_LENGTH)
    expect(createCustomActionLayoutHost(10).maxSourceLength).toBe(10)
  })

  it("exposes the answer by field name and the run in ctx", () => {
    const compiled = compileLayout(
      '{{ ["the term"] }}|{{ ctx.selection }}|{{ ctx.targetLanguage }}|{{ ctx.targetDir }}|{{ ctx.status }}|{% for f in ctx.fields %}{{ f.id }}:{{ f.value }}:{{ f.pending }};{% endfor %}',
    )
    if (!compiled.ok) throw compiled.error

    const html = renderLayoutHtml(
      compiled.compiled,
      buildCustomActionLayoutScope({
        outputSchema: [
          { id: "t", name: "the term", type: "string", description: "" },
          { id: "n", name: "count", type: "number", description: "" },
        ],
        value: { "the term": "blossom <b>" },
        selection: "blossoms",
        targetCode: "ar",
        status: "streaming",
      }),
    )

    expect(html).toBe(
      "blossom &lt;b&gt;|blossoms|Standard Arabic|rtl|streaming|t:blossom &lt;b&gt;:false;n::true;",
    )
  })

  // The words come from the i18n mock, tagged with the locale they were asked in.
  it.each([
    ["zh-Hans", "zh-CN"],
    ["zh-Hant", "zh-TW"],
    ["ja", "ja"],
    ["en", "en"],
    // No words in French: the UI language's (the mock's is en).
    ["fr", "en"],
  ] as const)("puts the card's words in ctx in the language of %s", (targetCode, locale) => {
    const compiled = compileLayout(
      "{{ ctx.sentenceAnalysisLabels.roles.subject }}|{{ ctx.sentenceAnalysisLabels.forms['present-participle'] }}|{{ ctx.improveWritingLabels.types['word-choice'] }}",
    )
    if (!compiled.ok) throw compiled.error
    const html = renderLayoutHtml(
      compiled.compiled,
      buildCustomActionLayoutScope({
        outputSchema: [],
        value: null,
        selection: "",
        targetCode,
        status: "done",
      }),
    )
    const prefix = "options.selectionToolbar.customActions.templates.sentenceAnalysis"
    const iwPrefix = "options.selectionToolbar.customActions.templates.improveWriting"
    expect(html).toBe(
      `${prefix}.roles.subject@${locale}|${prefix}.forms.presentParticiple@${locale}|${iwPrefix}.types.wordChoice@${locale}`,
    )
  })

  it("flags ctx keys the host does not declare", () => {
    const codes = lintLayout("{{ ctx.side }}", CUSTOM_ACTION_LAYOUT_HOST, []).map(
      (diagnostic) => diagnostic.code,
    )
    expect(codes).toContain("unknownContextKey")
    expect(lintLayout("{{ ctx.selection }}", CUSTOM_ACTION_LAYOUT_HOST, [])).toEqual([])
  })
})
