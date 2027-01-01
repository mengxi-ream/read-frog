// @vitest-environment jsdom
/**
 * Regression test for #1782: the options page crashed with
 * "Unrecognized extension value in extension set ([object Object])"
 * because the dependency graph resolved two copies of @codemirror/state
 * (and friends), so extensions created by one copy failed the other
 * copy's instanceof checks when EditorState flattened the extension set.
 *
 * These tests build the same extension sets as JSONCodeEditor,
 * CSSCodeEditor and LiquidCodeEditor (including react-codemirror's
 * basicSetup/theme defaults)
 * and resolve them through the app's own @codemirror/state instance.
 * They fail whenever the lockfile splits the CodeMirror packages again.
 */
import type { LayoutCompletionSource } from "@read-frog/layout-engine/codemirror"
import type { LiquidEditorField } from "../liquid-code-editor-extensions"
import { css } from "@codemirror/lang-css"
import { json, jsonParseLinter } from "@codemirror/lang-json"
import { closePercentBrace, liquid } from "@codemirror/lang-liquid"
import {
  diagnosticCount,
  forceLinting,
  forEachDiagnostic,
  linter,
  lintGutter,
} from "@codemirror/lint"
import { EditorState } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { refreshFieldPills } from "@read-frog/layout-engine/codemirror"
import { LAYOUT_CSS_BUDGET } from "@read-frog/layout-engine/contract"
import { DEFAULT_LAYOUT } from "@read-frog/layout-engine/presets"
import { color } from "@uiw/codemirror-extensions-color"
import {
  getDefaultExtensions,
  EditorState as ReactCodeMirrorEditorState,
} from "@uiw/react-codemirror"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cssLinter } from "@/utils/css/lint-css"
import { i18n } from "@/utils/i18n"
import {
  CUSTOM_ACTION_LAYOUT_HOST,
  CUSTOM_ACTION_UNUSED_LAYOUT_FILTERS,
} from "@/utils/layout-host/host"
import {
  layoutLengthLimit,
  liquidLayoutFieldPills,
  liquidLayoutIdPills,
  liquidLayoutLanguage,
  liquidLayoutLinter,
  refreshLayoutIdPills,
} from "../liquid-code-editor-extensions"

describe("codeMirror extension sets resolve with a single @codemirror/state instance", () => {
  it("shares one EditorState between the app and @uiw/react-codemirror", () => {
    expect(ReactCodeMirrorEditorState).toBe(EditorState)
  })

  // A second @codemirror/view throws nothing: the editor just never reads the
  // other copy's facets, so the languages' input handlers (closing tags, `%}`)
  // and the completion popup stop working without a word.
  it("shares one EditorView between the app and the Liquid language packages", () => {
    const state = EditorState.create({ extensions: [liquidLayoutLanguage(() => [])] })
    expect(state.facet(EditorView.inputHandler)).not.toHaveLength(0)
  })

  it("resolves the JSONCodeEditor extension set", () => {
    const allowEmptyJsonLinter = linter((view) => {
      const content = view.state.doc.toString().trim()
      if (!content) {
        return []
      }
      return jsonParseLinter()(view)
    })

    expect(() =>
      EditorState.create({
        extensions: [
          ...getDefaultExtensions({ theme: "dark" }),
          json(),
          allowEmptyJsonLinter,
          lintGutter(),
        ],
      }),
    ).not.toThrow()
  })

  it("resolves the CSSCodeEditor extension set", () => {
    expect(() =>
      EditorState.create({
        extensions: [
          ...getDefaultExtensions({ theme: "light" }),
          color,
          css(),
          cssLinter(),
          lintGutter(),
        ],
      }),
    ).not.toThrow()
  })

  it("resolves the LiquidCodeEditor extension set", () => {
    const fields = [{ id: "term", name: "term", type: "string" as const }]

    expect(() =>
      EditorState.create({
        doc: DEFAULT_LAYOUT,
        extensions: [
          ...getDefaultExtensions({ theme: "dark" }),
          liquidLayoutLanguage(() => fields),
          liquidLayoutLinter({ getFields: () => fields, maxLength: 32768 }),
          lintGutter(),
          liquidLayoutFieldPills(() => fields),
          layoutLengthLimit(32768, () => {}),
          EditorView.lineWrapping,
        ],
      }),
    ).not.toThrow()
  })
})

describe("liquid layout language", () => {
  // liquidLayoutLanguage, like the layout engine's layoutLanguage, swaps
  // lang-liquid's stock completion source by position, and lang-liquid is a
  // peer dependency: the version installed here is the one both get. This
  // fails first when an upgrade reshapes liquid()'s support.
  it("still finds lang-liquid's support in the shape the completion is swapped into", () => {
    const parts = liquid().support
    expect(Array.isArray(parts)).toBe(true)
    expect(parts).toHaveLength(4)
    expect((parts as unknown[])[3]).toBe(closePercentBrace)
  })

  function complete(doc: string) {
    const fields: LiquidEditorField[] = [
      { id: "f1", name: "the term", type: "number", description: "" },
    ]
    const state = EditorState.create({ doc, extensions: [liquidLayoutLanguage(() => fields)] })
    const pos = doc.length
    // The subset of CompletionContext lang-liquid's source reads.
    const context = {
      state,
      pos,
      explicit: false,
      matchBefore(expr: RegExp) {
        const line = state.doc.lineAt(pos)
        const before = line.text.slice(0, pos - line.from)
        const match = new RegExp(`(?:${expr.source})$`).exec(before)
        return match ? { from: pos - match[0].length, to: pos, text: match[0] } : null
      },
    }
    // The custom action's source replaces lang-liquid's stock one.
    const [source, ...others] = state.languageDataAt<LayoutCompletionSource>("autocomplete", pos)
    expect(others).toEqual([])
    return source!(context as unknown as Parameters<LayoutCompletionSource>[0])
  }

  it("completes output fields by name with their type, and ctx to the custom action keys", () => {
    const field = complete("{{ the")?.options.find((option) => option.label === "the term")
    expect(field).toMatchObject({ apply: '["the term"]', detail: i18n.t("dataTypes.number") })
    expect(field).not.toHaveProperty("info")

    expect(complete("{{ ctx.")?.options.map((option) => option.label)).toEqual(
      CUSTOM_ACTION_LAYOUT_HOST.ctxKeys,
    )
  })

  it("leaves out the filters that do nothing in a custom action, and offers the others", () => {
    const labels = complete("{{ Term | type_")?.options.map((option) => option.label) ?? []

    expect(labels).not.toContain("type_answer")
    expect(labels).not.toContain("type_compare")
    for (const name of CUSTOM_ACTION_UNUSED_LAYOUT_FILTERS) expect(labels).not.toContain(name)
    expect(labels).toEqual(expect.arrayContaining(["upcase", "newline_to_br", "math"]))
  })

  it("offers the filters that call Read Frog's functions", () => {
    const labels = (text: string) => complete(text)?.options.map((option) => option.label) ?? []

    expect(labels('{% assign me = "vocab.profile" | ca')).toContain("call")
    expect(labels('{% assign save = "notebase.add" | ac')).toContain("action")
  })

  it("rejects typing past the length cap but lets an oversized text shrink", () => {
    let rejected = 0
    const state = EditorState.create({
      doc: "12345",
      extensions: [layoutLengthLimit(6, () => rejected++)],
    })

    expect(state.update({ changes: { from: 5, insert: "6" } }).state.doc.toString()).toBe("123456")
    expect(state.update({ changes: { from: 5, insert: "67" } }).state.doc.toString()).toBe("12345")

    const oversized = EditorState.create({
      doc: "123456789",
      extensions: [layoutLengthLimit(6, () => rejected++)],
    })
    expect(oversized.update({ changes: { from: 0, to: 1 } }).state.doc.toString()).toBe("23456789")
  })
})

describe("liquid layout field pills", () => {
  let view: EditorView | null = null

  afterEach(() => {
    view?.destroy()
    view = null
  })

  const pillLabels = () =>
    [...view!.dom.querySelectorAll(".cm-rf-field-pill")].map((pill) => pill.textContent)

  it("shows references to output fields by name as pills, and leaves unknown names as text", () => {
    const doc = '{{ ["the term"] }}{% if Term != blank %}{{ ["nope"] }}{% endif %}'
    let fields: LiquidEditorField[] = [
      { id: "f1", name: "the term", type: "string", description: "" },
      { id: "f2", name: "Term", type: "string", description: "" },
    ]
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc, extensions: [liquidLayoutFieldPills(() => fields)] }),
    })

    expect(pillLabels()).toEqual(["the term", "Term"])
    expect(view.state.doc.toString()).toBe(doc)

    // A removed field stops being a pill once the editor refreshes.
    fields = fields.slice(0, 1)
    refreshFieldPills(view)
    expect(pillLabels()).toEqual(["the term"])
  })
})

describe("liquid layout id pills", () => {
  let view: EditorView | null = null

  afterEach(() => {
    view?.destroy()
    view = null
  })

  const pills = () =>
    [...view!.dom.querySelectorAll<HTMLElement>(".cm-rf-id-pill")].map((pill) => [
      pill.textContent,
      pill.title,
    ])

  function mount(doc: string, getNames: () => ReadonlyMap<string, string>) {
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc, extensions: [liquidLayoutIdPills(getNames)] }),
    })
    return view
  }

  const DOC =
    '{% assign found = "notebase.find" | call: notebase: "nb-1", column: "col-1", values: Term %}' +
    '{% assign save = "notebase.add" | action: notebase: "nb-1", col-1: Term, "col 2": Term %}' +
    '<p title="nb-1">col-1</p>'

  it("shows the ids a call names as their names, and keeps the ids in the text", () => {
    let names = new Map([
      ["nb-1", "Vocabulary"],
      ["col-1", "Word"],
    ])
    const editor = mount(DOC, () => names)

    // Where a call spells them only: not the same text elsewhere in the layout.
    expect(pills()).toEqual([
      ["Vocabulary", "nb-1"],
      ["Word", "col-1"],
      ["Vocabulary", "nb-1"],
      ["Word", "col-1"],
    ])
    expect(editor.state.doc.toString()).toBe(DOC)

    // Names that arrive later show once the editor is told.
    names = new Map([...names, ["col 2", "Meaning"]])
    expect(pills()).toHaveLength(4)
    refreshLayoutIdPills(editor)
    expect(pills().at(-1)).toEqual(["Meaning", "col 2"])
    expect(pills()).toHaveLength(5)
  })

  it("leaves an id it has no name for as written", () => {
    mount(DOC, () => new Map([["col-1", "Word"]]))

    expect(pills()).toEqual([
      ["Word", "col-1"],
      ["Word", "col-1"],
    ])
  })

  it("keeps the pills while the text does not parse, but for an id that was edited", () => {
    const names = new Map([
      ["nb-1", "Vocabulary"],
      ["col-1", "Word"],
    ])
    const editor = mount(DOC, () => names)

    // An unclosed tag at the end: nothing can be analyzed until it is closed.
    editor.dispatch({ changes: { from: DOC.length, insert: "{% if" } })
    expect(pills()).toHaveLength(4)

    const at = DOC.indexOf("nb-1")
    editor.dispatch({ changes: { from: at, to: at + 4, insert: "nb-2" } })
    expect(pills()).toEqual([
      ["Word", "col-1"],
      ["Vocabulary", "nb-1"],
      ["Word", "col-1"],
    ])
  })
})

describe("liquid layout linter messages", () => {
  const LINT_KEY = "options.selectionToolbar.customActions.form.layout.lint"
  const CSS_LIMIT_KEY = "options.selectionToolbar.customActions.form.layout.cssLimit"
  const fields: LiquidEditorField[] = [{ id: "f1", name: "Term", type: "string", description: "" }]
  const depth = LAYOUT_CSS_BUDGET.blockDepth + 1
  let view: EditorView | null = null

  afterEach(() => {
    view?.destroy()
    view = null
    vi.restoreAllMocks()
  })

  async function lintMessages(doc: string): Promise<string[]> {
    // The mocked i18n.t returns the key alone; keep the params too, to see
    // what each message is given.
    vi.spyOn(i18n, "t").mockImplementation((key: string, params?: string[]) =>
      params ? `${key}(${params.join(", ")})` : key,
    )
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc,
        extensions: [liquidLayoutLinter({ getFields: () => fields, maxLength: 32768 })],
      }),
    })
    forceLinting(view)
    await vi.waitFor(() => expect(diagnosticCount(view!.state)).toBeGreaterThan(0))
    const messages: string[] = []
    forEachDiagnostic(view.state, (diagnostic) => messages.push(diagnostic.message))
    return messages
  }

  // The codes layout-engine 0.10.0 added, and the ones for calls, each in a
  // layout that reports it.
  const cases = [
    {
      code: "cssTooComplex",
      doc: `<style>${"a{".repeat(depth)}${"}".repeat(depth)}</style>{{ Term }}`,
      message: `${LINT_KEY}.cssTooComplex(${CSS_LIMIT_KEY}.blockDepth(${LAYOUT_CSS_BUDGET.blockDepth}))`,
    },
    {
      code: "typeAnswerFilterNotLast",
      doc: "{{ Term | type_answer | upcase }}",
      message: `${LINT_KEY}.typeAnswerFilterNotLast`,
    },
    {
      code: "typeAnswerFilterInAttribute",
      doc: '<p title="{{ Term | type_answer }}">{{ Term }}</p>',
      message: `${LINT_KEY}.typeAnswerFilterInAttribute`,
    },
    {
      code: "typeAnswerUnsupported",
      doc: '{{ "word" | type_answer }}{{ Term }}',
      message: `${LINT_KEY}.typeAnswerUnsupported`,
    },
    // A call that does nothing: each says which function, and what is wrong.
    {
      code: "unknownFunction",
      doc: '{% assign me = "vocab.level" | call: lang: "en" %}{{ Term }}',
      message: `${LINT_KEY}.unknownFunction(vocab.level)`,
    },
    {
      code: "functionWrongFilter",
      doc: '{% assign save = "notebase.add" | call: notebase: "nb-1" %}{{ Term }}',
      message: `${LINT_KEY}.functionWrongFilter(notebase.add, action)`,
    },
    {
      code: "functionMissingParam",
      doc: '{% assign save = "maimemo.add" | action: word: Term %}{{ Term }}',
      message: `${LINT_KEY}.functionMissingParam(maimemo.add, notepad)`,
    },
    {
      code: "functionUnknownParam",
      doc: '{% assign me = "vocab.profile" | call: lang: "en", level: "B2" %}{{ Term }}',
      message: `${LINT_KEY}.functionUnknownParam(vocab.profile, level)`,
    },
  ]

  for (const { code, doc, message } of cases) {
    it(`words ${code} in the extension's own message`, async () => {
      expect(await lintMessages(doc)).toContain(message)
    })
  }

  // A custom action takes no typed answers: right after a field, where the
  // engine leaves it to the host, type_answer draws nothing too.
  it("reports type_answer right after a field once, where it draws nothing", async () => {
    const unsupported = `${LINT_KEY}.typeAnswerUnsupported`
    const messages = await lintMessages(
      '{{ Term | type_answer }}{{ ["Term"] | type_answer: "exact" }}',
    )
    expect(messages.filter((message) => message === unsupported)).toHaveLength(2)

    view?.destroy()
    // Where the engine reports it itself, it is reported once.
    const engineOnly = await lintMessages('{{ "word" | type_answer }}{{ Term }}')
    expect(engineOnly.filter((message) => message === unsupported)).toHaveLength(1)
  })
})
