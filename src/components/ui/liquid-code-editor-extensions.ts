/**
 * CodeMirror extensions for the custom action Layout editor: the layout
 * engine's Liquid + HTML completion, linter and field pills
 * (@read-frog/layout-engine/codemirror) in the extension's words and for what
 * a custom action draws, and the length cap.
 *
 * Only liquid-code-editor.tsx (lazy-loaded on the options page) and its tests
 * import this: @codemirror/lang-liquid drags in lang-html, lang-css and
 * lang-javascript.
 */

import type { ChangeDesc, EditorState, Extension } from "@codemirror/state"
import type { DecorationSet, ViewUpdate } from "@codemirror/view"
import type { LayoutCompletionSource } from "@read-frog/layout-engine/codemirror"
import type {
  LayoutCssBudgetLimit,
  LayoutField,
  LayoutLintCode,
} from "@read-frog/layout-engine/contract"
import type { LayoutDiagnostic } from "@read-frog/layout-engine/editor"
import type { SelectionToolbarCustomActionOutputType } from "@/types/config/selection-toolbar"
import { closePercentBrace, liquid } from "@codemirror/lang-liquid"
import { linter } from "@codemirror/lint"
import { EditorState as CodeMirrorState, StateEffect } from "@codemirror/state"
import { Decoration, EditorView, ViewPlugin, WidgetType } from "@codemirror/view"
import {
  createLayoutCompletionSource,
  fieldPills,
  toLayoutEditorDiagnostics,
} from "@read-frog/layout-engine/codemirror"
import { LAYOUT_CSS_BUDGET } from "@read-frog/layout-engine/contract"
import { analyzeLayout, lintLayout } from "@read-frog/layout-engine/editor"
import { ExternalChange } from "@uiw/react-codemirror"
import { i18n } from "@/utils/i18n"
import { analyzeLayoutCallUsage } from "@/utils/layout-calls/usage"
import {
  createCustomActionLayoutHost,
  CUSTOM_ACTION_LAYOUT_HOST,
  CUSTOM_ACTION_UNUSED_LAYOUT_FILTERS,
} from "@/utils/layout-host/host"

// A custom action output field, as the editor completes and lints it.
export interface LiquidEditorField extends LayoutField {
  type: SelectionToolbarCustomActionOutputType
}

// ---------------------------------------------------------------------------
// Completions

function describeField(field: LayoutField): string {
  return i18n.t(`dataTypes.${field.type as SelectionToolbarCustomActionOutputType}`)
}

// The engine's completion, without the filters that do nothing in a custom
// action (CUSTOM_ACTION_UNUSED_LAYOUT_FILTERS).
function customActionCompletionSource(
  getFields: () => readonly LiquidEditorField[],
): LayoutCompletionSource {
  const complete = createLayoutCompletionSource({
    host: CUSTOM_ACTION_LAYOUT_HOST,
    getFields,
    describeField,
  })
  return (context) => {
    const result = complete(context)
    if (!result) return result
    const options = result.options.filter(
      (option) =>
        option.type !== "function" ||
        !(CUSTOM_ACTION_UNUSED_LAYOUT_FILTERS as ReadonlySet<string>).has(option.label),
    )
    return options.length > 0 ? { ...result, options } : null
  }
}

// lang-liquid with that completion in place of its stock one, as the engine's
// layoutLanguage puts its own: by position in liquid()'s support.
export function liquidLayoutLanguage(getFields: () => readonly LiquidEditorField[]): Extension {
  const support = liquid()
  const completion = support.language.data.of({
    autocomplete: customActionCompletionSource(getFields),
  })
  const parts = support.support
  return Array.isArray(parts) && parts.length === 4 && parts[3] === closePercentBrace
    ? [support.language, parts[0], completion, parts[2], parts[3]]
    : [support, completion]
}

// ---------------------------------------------------------------------------
// Field pills

// Each reference to a known output field (`["Term"]`, or a bare `Term`) shows
// as a pill with the field's name; the text keeps the reference. A pill is
// atomic: the cursor steps over it and Backspace deletes the whole reference.
// Unknown names stay text, for the linter to flag. Their colors come from
// `--rf-field-pill-background` / `--rf-field-pill-foreground`.
export function liquidLayoutFieldPills(getFields: () => readonly LiquidEditorField[]): Extension {
  return fieldPills({ host: CUSTOM_ACTION_LAYOUT_HOST, getFields })
}

// ---------------------------------------------------------------------------
// Id pills

// A layout names a Notebase and its columns by id, so a rename breaks nothing;
// an id says nothing to a reader, so each one the editor has a name for shows
// as a pill with the name. The text keeps the id, and like a field pill it is
// atomic. An id without a name (someone else's Notebase) stays as written.

class IdPillWidget extends WidgetType {
  constructor(
    readonly id: string,
    readonly label: string,
  ) {
    super()
  }

  override eq(other: IdPillWidget): boolean {
    return other.id === this.id && other.label === this.label
  }

  toDOM(view: EditorView): HTMLElement {
    const pill = view.dom.ownerDocument.createElement("span")
    pill.className = "cm-rf-id-pill"
    pill.title = this.id
    pill.textContent = this.label
    return pill
  }

  override ignoreEvent(): boolean {
    return false
  }
}

const refreshIdPills = StateEffect.define()

/** Rebuilds the id pills of `view` against its names: call it when they change. */
export function refreshLayoutIdPills(view: EditorView): void {
  view.dispatch({ effects: refreshIdPills.of(null) })
}

const idPillTheme = EditorView.baseTheme({
  ".cm-rf-id-pill": {
    padding: "0 0.3em",
    borderRadius: "4px",
    backgroundColor: "rgba(232, 185, 35, 0.24)",
    fontFamily: "var(--font-sans, sans-serif)",
  },
})

export function liquidLayoutIdPills(getNames: () => ReadonlyMap<string, string>): Extension {
  const build = (
    state: EditorState,
    previous: DecorationSet,
    changes: ChangeDesc | null,
  ): DecorationSet => {
    const source = state.doc.toString()
    if (analyzeLayout(source).parseError) {
      // Mid-edit the text often does not parse: keep the pills there were,
      // minus any whose id changed.
      return (changes ? previous.map(changes) : previous).update({
        filter: (from, to, value) =>
          state.sliceDoc(from, to) === (value.spec.widget as IdPillWidget).id,
      })
    }
    const names = getNames()
    return Decoration.set(
      analyzeLayoutCallUsage(source).ids.flatMap((ref) => {
        const label = names.get(ref.id)
        return label === undefined
          ? []
          : [
              Decoration.replace({ widget: new IdPillWidget(ref.id, label) }).range(
                ref.from,
                ref.to,
              ),
            ]
      }),
    )
  }

  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.decorations = build(view.state, Decoration.none, null)
      }

      update(update: ViewUpdate) {
        const refresh = update.transactions.some((tr) =>
          tr.effects.some((effect) => effect.is(refreshIdPills)),
        )
        if (update.docChanged || refresh) {
          this.decorations = build(update.state, this.decorations, update.changes)
        }
      }
    },
    {
      decorations: (value) => value.decorations,
      provide: (self) =>
        EditorView.atomicRanges.of((view) => view.plugin(self)?.decorations ?? Decoration.none),
    },
  )
  return [plugin, idPillTheme]
}

// ---------------------------------------------------------------------------
// Diagnostics

const LINT_KEY = "options.selectionToolbar.customActions.form.layout.lint"

const CTX_KEYS = CUSTOM_ACTION_LAYOUT_HOST.ctxKeys

// The complexity limit CSS went over (cssTooComplex's params), in words.
function describeCssLimit(limit: string, max: string): string {
  if (!Object.hasOwn(LAYOUT_CSS_BUDGET, limit)) return limit
  return i18n.t(
    `options.selectionToolbar.customActions.form.layout.cssLimit.${limit as LayoutCssBudgetLimit}`,
    [max],
  )
}

const LINT_MESSAGES: Record<LayoutLintCode, (params: string[]) => string> = {
  parseError: ([message = ""]) => i18n.t(`${LINT_KEY}.parseError`, [message]),
  unknownField: ([name = ""]) => i18n.t(`${LINT_KEY}.unknownField`, [name]),
  unknownContextKey: ([key = ""]) =>
    i18n.t(`${LINT_KEY}.unknownContextKey`, [key, CTX_KEYS.join(", ")]),
  fieldShadowedByLocal: ([name = ""]) => i18n.t(`${LINT_KEY}.fieldShadowedByLocal`, [name]),
  liquidInStyle: () => i18n.t(`${LINT_KEY}.liquidInStyle`),
  styleInConditional: ([tag = ""]) => i18n.t(`${LINT_KEY}.styleInConditional`, [tag]),
  cssImport: () => i18n.t(`${LINT_KEY}.cssImport`),
  cssFontFace: () => i18n.t(`${LINT_KEY}.cssFontFace`),
  unquotedAttributeOutput: () => i18n.t(`${LINT_KEY}.unquotedAttributeOutput`),
  filterIgnored: ([tag = ""]) => i18n.t(`${LINT_KEY}.filterIgnored`, [tag]),
  newlineToBrNotLast: () => i18n.t(`${LINT_KEY}.newlineToBrNotLast`),
  mathFilterNotLast: ([filter = ""]) => i18n.t(`${LINT_KEY}.mathFilterNotLast`, [filter]),
  mathFilterInAttribute: ([filter = ""]) => i18n.t(`${LINT_KEY}.mathFilterInAttribute`, [filter]),
  mediaFilterNotLast: () => i18n.t(`${LINT_KEY}.mediaFilterNotLast`),
  mediaFilterInAttribute: () => i18n.t(`${LINT_KEY}.mediaFilterInAttribute`),
  cssTooComplex: ([limit = "", max = ""]) =>
    i18n.t(`${LINT_KEY}.cssTooComplex`, [describeCssLimit(limit, max)]),
  typeAnswerFilterNotLast: () => i18n.t(`${LINT_KEY}.typeAnswerFilterNotLast`),
  typeAnswerFilterInAttribute: () => i18n.t(`${LINT_KEY}.typeAnswerFilterInAttribute`),
  typeAnswerUnsupported: () => i18n.t(`${LINT_KEY}.typeAnswerUnsupported`),
  unknownFunction: ([name = ""]) => i18n.t(`${LINT_KEY}.unknownFunction`, [name]),
  functionWrongFilter: ([name = "", filter = ""]) =>
    i18n.t(`${LINT_KEY}.functionWrongFilter`, [name, filter]),
  functionMissingParam: ([name = "", param = ""]) =>
    i18n.t(`${LINT_KEY}.functionMissingParam`, [name, param]),
  functionUnknownParam: ([name = "", param = ""]) =>
    i18n.t(`${LINT_KEY}.functionUnknownParam`, [name, param]),
  tooLong: ([maxLength = ""]) => i18n.t(`${LINT_KEY}.tooLong`, [maxLength]),
  fieldNotShown: ([name = ""]) => i18n.t(`${LINT_KEY}.fieldNotShown`, [name]),
  reservedFieldName: ([name = ""]) => i18n.t(`${LINT_KEY}.reservedFieldName`, [name]),
}

function getLayoutDiagnosticMessage(diagnostic: LayoutDiagnostic): string {
  return LINT_MESSAGES[diagnostic.code](diagnostic.params ?? [])
}

// Codes the editor does not mark in the text: unused fields show as chips
// next to the editor instead of a squiggle at offset 0.
const OFF_TEXT_CODES: readonly LayoutLintCode[] = ["fieldNotShown"]

// A custom action never takes a typed answer, so `type_answer` draws nothing
// in its layout, even right after a field, where the engine leaves the report
// to the host (it reports every other place itself).
function lintTypeAnswerAfterField(source: string): LayoutDiagnostic[] {
  const analysis = analyzeLayout(source)
  if (analysis.parseError) return []
  return analysis.values.flatMap((value): LayoutDiagnostic[] => {
    const [first] = value.filters
    if (value.kind !== "output" || value.field === null || first?.name !== "type_answer") {
      return []
    }
    return [{ code: "typeAnswerUnsupported", severity: "warning", from: first.from, to: first.to }]
  })
}

export function liquidLayoutLinter(options: {
  getFields: () => readonly LiquidEditorField[]
  maxLength: number
}): Extension {
  const host =
    options.maxLength === CUSTOM_ACTION_LAYOUT_HOST.maxSourceLength
      ? CUSTOM_ACTION_LAYOUT_HOST
      : createCustomActionLayoutHost(options.maxLength)
  // As the engine's layoutLinter, with the custom action's own type_answer report.
  return linter(
    (view) => {
      const doc = view.state.doc.toString()
      const diagnostics = [
        ...lintLayout(doc, host, options.getFields()),
        ...lintTypeAnswerAfterField(doc),
      ].sort((a, b) => a.from - b.from || a.to - b.to)
      return toLayoutEditorDiagnostics(diagnostics, doc.length, {
        message: getLayoutDiagnosticMessage,
        ignore: OFF_TEXT_CODES,
      })
    },
    { delay: 300 },
  )
}

// ---------------------------------------------------------------------------
// Length cap

/**
 * Rejects a typed or pasted edit that would take the layout past `maxLength`
 * (the config schema's cap), instead of letting the draft become unsaveable.
 * Edits that shrink an oversized text still go through, and so do external
 * rewrites (their callers check the cap themselves).
 */
export function layoutLengthLimit(maxLength: number, onReject: () => void): Extension {
  return CodeMirrorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || tr.annotation(ExternalChange)) return tr
    const length = tr.newDoc.length
    if (length <= maxLength || length <= tr.startState.doc.length) return tr
    queueMicrotask(onReject)
    return []
  })
}
