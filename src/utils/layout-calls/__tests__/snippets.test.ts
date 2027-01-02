import { compileLayout, renderLayoutHtml } from "@read-frog/layout-engine/core"
import { lintLayout } from "@read-frog/layout-engine/editor"
import { describe, expect, it } from "vitest"
import { buildCustomActionLayoutScope, CUSTOM_ACTION_LAYOUT_HOST } from "@/utils/layout-host/host"
import {
  buildActionSaveSnippet,
  buildAnkiSnippet,
  buildMaimemoSnippet,
  buildNotebaseSnippet,
  buildVocabProfileSnippet,
  freeSaveGroup,
  itemExpression,
  saveListStylesToPrepend,
} from "../snippets"
import { analyzeLayoutCallUsage } from "../usage"

const FIELDS = [
  { id: "f1", name: "生词", type: "string", description: "" },
  { id: "f2", name: "Term", type: "string", description: "" },
] as const

// Every snippet must compile, and say nothing to the linter but that some
// field is not shown.
function expectClean(source: string) {
  expect(compileLayout(source).ok).toBe(true)
  expect(
    lintLayout(source, CUSTOM_ACTION_LAYOUT_HOST, FIELDS).filter(
      (diagnostic) => diagnostic.code !== "fieldNotShown",
    ),
  ).toEqual([])
}

const LIST = {
  notebaseId: "nb-1",
  listField: "生词",
  itemKeys: ["word", "part of speech", "meaning"],
  columns: [
    { columnId: "c-word", expression: "item.word" },
    { columnId: "c-meaning", expression: "item.meaning" },
    { columnId: "c-sentence", expression: "ctx.selection" },
  ],
  find: { columnId: "c-word", expression: "item.word", itemKey: "word", showColumnId: "c-meaning" },
  save: true,
  saveAll: true,
  group: "saves",
  savedBeforeLabel: "Saved before:",
} as const

describe("buildNotebaseSnippet", () => {
  it("writes a row and a trigger per item of a list, with what was saved before and a trigger for all", () => {
    const source = buildNotebaseSnippet(LIST)
    expect(source).toBe(`{% assign items = ["生词"] | parse_json %}
{% assign values = items | map: "word" %}
{% assign found = "notebase.find" | call: notebase: "nb-1", column: "c-word", values: values, show: "c-meaning" %}
{% for item in items %}
{% assign old = found | where: "value", item.word | first %}
{% assign save = "notebase.add" | action: notebase: "nb-1", c-word: item.word, c-meaning: item.meaning, c-sentence: ctx.selection %}
<div class="rf-save-row">
  <b dir="auto">{{ item.word }}</b><span dir="auto">{{ item["part of speech"] }} {{ item.meaning }}</span>{% if old %}<small class="rf-save-old" dir="auto"><span dir="auto">Saved before:</span>{% if old.show %} {{ old.show }}{% endif %}</small>{% endif %}
  <button type="button" data-call="{{ save }}" data-call-group="saves"></button>
</div>
{% endfor %}
<div class="rf-save-all"><button type="button" data-call-all="saves"></button></div>
`)
    expectClean(source)
    expect(analyzeLayoutCallUsage(source).uses).toEqual([
      { fn: "notebase.find", notebase: "nb-1", column: "c-word", show: "c-meaning" },
      { fn: "notebase.add", notebase: "nb-1" },
    ])
  })

  it("leaves out what was not asked for", () => {
    const plain = buildNotebaseSnippet({ ...LIST, find: null, saveAll: false })
    expect(plain).not.toContain("notebase.find")
    expect(plain).not.toContain("data-call-all")
    expectClean(plain)

    const findOnly = buildNotebaseSnippet({ ...LIST, save: false })
    expect(findOnly).not.toContain("notebase.add")
    expect(findOnly).not.toContain("<button")
    expectClean(findOnly)
  })

  it("writes one trigger for the whole answer", () => {
    const source = buildNotebaseSnippet({
      ...LIST,
      listField: null,
      itemKeys: [],
      columns: [{ columnId: "c-word", expression: '["Term"]' }],
      find: { columnId: "c-word", expression: '["Term"]' },
    })
    expect(source)
      .toBe(`{% assign found = "notebase.find" | call: notebase: "nb-1", column: "c-word", values: ["Term"] %}
{% assign old = found[0] %}
{% assign save = "notebase.add" | action: notebase: "nb-1", c-word: ["Term"] %}
<div class="rf-save-one"><button type="button" data-call="{{ save }}"></button>{% if old %}<small class="rf-save-old" dir="auto"><span dir="auto">Saved before:</span>{% if old.show %} {{ old.show }}{% endif %}</small>{% endif %}</div>
`)
    expectClean(source)
  })

  // What was saved before is only known after the card looks finished. It
  // goes into the row that is there, and the styles keep that row to one line
  // and cut what does not fit: it adds no line and moves no button, the one
  // after it in a list's row neither.
  it("puts what was saved before where it moves nothing when it arrives", () => {
    const scope = buildCustomActionLayoutScope({
      outputSchema: [...FIELDS],
      value: { 生词: '[{"word":"cite","meaning":"to quote"},{"word":"plane"}]', Term: "cite" },
      selection: "",
      targetCode: "en",
      status: "done",
    })
    const render = (source: string, found: unknown) => {
      const compiled = compileLayout(source)
      if (!compiled.ok) throw compiled.error
      return renderLayoutHtml(compiled.compiled, scope, {
        calls: { query: () => found, mutation: () => "save-1" },
      })
    }
    const found = [{ value: "cite", show: "to summon" }]
    const mark =
      '<small class="rf-save-old" dir="auto"><span dir="auto">Saved before:</span> to summon</small>'

    const list = buildNotebaseSnippet(LIST)
    expect(render(list, found)).toContain(`<span dir="auto"> to quote</span>${mark}\n  <button`)
    expect(render(list, found).replace(mark, "")).toBe(render(list, undefined))

    const one = buildNotebaseSnippet({ ...LIST, listField: null, itemKeys: [] })
    expect(render(one, found)).toContain(`</button>${mark}</div>`)
    expect(render(one, found).replace(mark, "")).toBe(render(one, undefined))

    // With nothing to press, the line it is on is there from the start.
    const findOnly = buildNotebaseSnippet({ ...LIST, listField: null, itemKeys: [], save: false })
    expect(render(findOnly, undefined)).toContain('<p class="rf-save-old" dir="auto">&nbsp;</p>')
    expect(render(findOnly, found)).toContain(
      '<p class="rf-save-old" dir="auto"><span dir="auto">Saved before:</span> to summon</p>',
    )

    // Every part of a row is cut where it does not fit, the word too: a
    // phrase that wrapped when the mark came would make the row taller.
    const styles = saveListStylesToPrepend("")
    expect(styles).toContain(
      ".rf-save-row>b,.rf-save-row>span,.rf-save-old{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    )
    expect(styles).toContain(".rf-save-row>b{flex:none;max-width:45%}")
  })

  // A "save all" takes every trigger of its group, whichever list wrote it.
  it("gives a second list a group of its own, so each save-all takes its own list's notes", () => {
    const first = buildNotebaseSnippet({ ...LIST, notebaseId: "nb-a", group: freeSaveGroup("") })
    const second = buildNotebaseSnippet({
      ...LIST,
      notebaseId: "nb-b",
      listField: "Term",
      group: freeSaveGroup(first),
    })
    const compiled = compileLayout(first + second)
    if (!compiled.ok) throw compiled.error
    const items = JSON.stringify([{ word: "cite" }, { word: "trust" }, { word: "plane" }])
    const notebaseOf = new Map<string, unknown>()
    const html = renderLayoutHtml(
      compiled.compiled,
      buildCustomActionLayoutScope({
        outputSchema: FIELDS,
        value: { 生词: items, Term: items },
        selection: "",
        targetCode: "en",
        status: "done",
      }),
      {
        calls: {
          query: () => undefined,
          mutation: (_name, args) => {
            const id = `save-${notebaseOf.size}`
            notebaseOf.set(id, args.notebase)
            return id
          },
        },
      },
    )

    const saveAlls = [...html.matchAll(/data-call-all="([^"]+)"/g)].map(([, group]) => group)
    expect(saveAlls).toHaveLength(2)
    expect(
      saveAlls.map((group) =>
        [...html.matchAll(/data-call="([^"]+)" data-call-group="([^"]+)"/g)]
          .filter(([, , of]) => of === group)
          .map(([, id]) => notebaseOf.get(id!)),
      ),
    ).toEqual([
      ["nb-a", "nb-a", "nb-a"],
      ["nb-b", "nb-b", "nb-b"],
    ])
  })

  it("names a group the layout does not have yet", () => {
    expect(freeSaveGroup("<p></p>")).toBe("saves")
    expect(freeSaveGroup('<button data-call-all="saves"></button>')).toBe("saves-2")
    expect(freeSaveGroup("data-call-group='saves' data-call-group=saves-2")).toBe("saves-3")
    // Another name that only starts the same is not this one.
    expect(freeSaveGroup('<button data-call-all="saves-later"></button>')).toBe("saves")
  })

  it("keeps a label from opening a tag, and quotes a column that is not a plain word", () => {
    const source = buildNotebaseSnippet({
      ...LIST,
      columns: [{ columnId: "the column", expression: "item.word" }],
      savedBeforeLabel: "{{ x }} <b>",
    })
    expect(source).toContain('"the column": item.word')
    expect(source).not.toContain("{{ x }}")
    expectClean(source)
  })
})

describe("the other snippets", () => {
  it("compile, and call what they say", () => {
    const sources = [
      buildVocabProfileSnippet("en", "Your level:"),
      buildActionSaveSnippet("default-dictionary", [
        { fieldId: "default-dictionary-term", expression: '["Term"]' },
        { fieldId: "default-dictionary-context", expression: "ctx.selection" },
      ]),
      buildAnkiSnippet("Read Frog", "Basic", [
        { ankiField: "Front", expression: '["Term"]' },
        { ankiField: "Back side", expression: "ctx.selection" },
      ]),
      buildMaimemoSnippet("np-1", '["Term"]'),
    ]
    for (const source of sources) expectClean(source)
    // The line is there before the level is: nothing below it moves when it comes.
    expect(sources[0]).toContain(
      "<p>{% if me.level %}Your level: {{ me.level }}{% else %}&nbsp;{% endif %}</p>",
    )
    // A full-width colon brings its own room: no space after it.
    expect(buildVocabProfileSnippet("en", "你的水平：")).toContain(
      "你的水平：{{ me.level }}{% else %}",
    )
    expect(
      buildNotebaseSnippet({
        notebaseId: "n",
        listField: null,
        itemKeys: [],
        columns: [],
        find: { columnId: "c", expression: "Term", showColumnId: "s" },
        save: false,
        saveAll: false,
        group: "saves",
        savedBeforeLabel: "以前存过：",
      }),
    ).toContain("以前存过：</span>{% if old.show %}{{ old.show }}{% endif %}")
    expect(sources.flatMap((source) => analyzeLayoutCallUsage(source).uses)).toEqual([
      { fn: "vocab.profile", lang: "en" },
      { fn: "action.save", action: "default-dictionary", to: null },
      { fn: "anki.add", deck: "Read Frog", type: "Basic" },
      { fn: "maimemo.add", notepad: "np-1" },
    ])
    expect(sources[2]).toContain('"Back side": ctx.selection')
  })

  it("spell an item's key as Liquid can read it", () => {
    expect(itemExpression("word")).toBe("item.word")
    expect(itemExpression("part of speech")).toBe('item["part of speech"]')
    expect(itemExpression("词")).toBe('item["词"]')
  })

  it("bring their styles once", () => {
    expect(saveListStylesToPrepend("<p></p>")).toContain(".rf-save-row")
    expect(saveListStylesToPrepend("<style>.rf-save-row{}</style>")).toBe("")
  })
})
