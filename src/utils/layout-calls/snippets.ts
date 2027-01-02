import {
  escapeLayoutLiteral,
  formatFieldRef,
  formatLiquidString,
} from "@read-frog/layout-engine/contract"

// The code the layout editor writes for the reader: a save trigger, or a look
// at what was saved before, with the ids picked in a dialog. It is ordinary
// layout source once inserted, the reader's to change.
//
// What a card reads comes after it looks finished, perhaps as the reader is
// about to press a button. So nothing read adds a line or moves a trigger:
// what was saved before goes into a row that is already there, which stays
// one line and cuts what does not fit (as the rows of words-layout.ts do),
// and a line of its own is there from the start. Every part of the row is
// cut, the word too: left to wrap, a phrase would give way to the mark by
// taking a second line.

/** The rows and the bar a list of triggers is drawn in, and the one row of a single trigger. */
const LAYOUT_SAVE_LIST_CSS = `.rf-save-row,.rf-save-one{display:flex;align-items:center;gap:8px}
.rf-save-row{padding:6px 0;border-top:1px solid var(--rf-border)}
.rf-save-row>b,.rf-save-row>span,.rf-save-old{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rf-save-row>b{flex:none;max-width:45%}
.rf-save-row>span{flex:1}
.rf-save-old{margin:0;font-size:12px;color:var(--rf-muted-foreground)}
.rf-save-row>.rf-save-old{max-width:45%}
.rf-save-all{display:flex;justify-content:flex-end;padding-top:8px;border-top:1px solid var(--rf-border)}`

/** The style block to put before a snippet whose classes the layout does not style yet. */
export function saveListStylesToPrepend(source: string): string {
  return /\.rf-save-row\b/.test(source) ? "" : `<style>\n${LAYOUT_SAVE_LIST_CSS}\n</style>\n`
}

/**
 * A group name the layout does not have yet. A list's "save all" takes every
 * trigger of its group, so a second list must not share the first one's.
 */
export function freeSaveGroup(source: string): string {
  const isTaken = (name: string) => new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(source)
  let group = "saves"
  for (let next = 2; isTaken(group); next++) group = `saves-${next}`
  return group
}

/** An argument's name: as it is when a plain word, else quoted. */
function argumentName(name: string): string {
  return /^[\w-]+$/.test(name) ? name : formatLiquidString(name)
}

/** One key of the loop's `item`. */
export function itemExpression(key: string): string {
  return /^[A-Z_][\w-]*$/i.test(key) ? `item.${key}` : `item[${formatLiquidString(key)}]`
}

export interface NotebaseSnippetInput {
  notebaseId: string
  /**
   * The output field that holds a JSON list, each of whose items gets a row
   * with a trigger; null for one trigger that saves the whole answer.
   */
  listField: string | null
  /** In a list: the keys of an item a row shows, its headword first. */
  itemKeys: readonly string[]
  /** What is saved: a column's id, and the Liquid expression of what goes into it. */
  columns: ReadonlyArray<{ columnId: string; expression: string }>
  /**
   * Marks what was saved before: `expression` is looked up in the column
   * `columnId`, and what the note found has in `showColumnId` is shown. In a
   * list, `itemKey` is the item's key the expression reads.
   */
  find: { columnId: string; expression: string; itemKey?: string; showColumnId?: string } | null
  /** Left out: only the look at what was saved before is written. */
  save: boolean
  /** In a list: a trigger for all of them after the rows. */
  saveAll: boolean
  /** In a list: the group its triggers are in, one no other list has (`freeSaveGroup`). */
  group: string
  /** The words before what was saved, in the reader's language. */
  savedBeforeLabel: string
}

function findCall(input: NotebaseSnippetInput, values: string): string {
  const { find } = input
  if (!find) return ""
  const show = find.showColumnId ? `, show: ${formatLiquidString(find.showColumnId)}` : ""
  return `{% assign found = "notebase.find" | call: notebase: ${formatLiquidString(input.notebaseId)}, column: ${formatLiquidString(find.columnId)}, values: ${values}${show} %}\n`
}

function saveCall(input: NotebaseSnippetInput): string {
  const fields = input.columns
    .map(({ columnId, expression }) => `, ${argumentName(columnId)}: ${expression}`)
    .join("")
  return `{% assign save = "notebase.add" | action: notebase: ${formatLiquidString(input.notebaseId)}${fields} %}\n`
}

/**
 * What goes between a label and the value after it: a space after a label
 * that ends in an ASCII mark ("Saved before:"), nothing after a full-width
 * one ("以前存过："), which brings its own room.
 */
function gapAfter(label: string): string {
  return /[\u0021-\u007e]$/.test(label) ? " " : ""
}

/**
 * The words for what was saved before, and what the note found holds. The line
 * goes by the latter's direction: the words have a `dir` of their own, which the
 * line's `dir="auto"` passes over.
 */
function savedBeforeText(input: NotebaseSnippetInput): string {
  const label = escapeLayoutLiteral(input.savedBeforeLabel)
  return `<span dir="auto">${label}</span>{% if old.show %}${gapAfter(input.savedBeforeLabel)}{{ old.show }}{% endif %}`
}

/** What was saved before, for a row that is there without it. */
function savedBefore(input: NotebaseSnippetInput): string {
  if (!input.find) return ""
  return `{% if old %}<small class="rf-save-old" dir="auto">${savedBeforeText(input)}</small>{% endif %}`
}

/** One trigger, or what was saved before alone, for the whole answer. */
function singleRow(input: NotebaseSnippetInput): string {
  const trigger = `<button type="button" data-call="{{ save }}"></button>`
  if (!input.find) return input.save ? trigger : ""
  if (input.save) return `<div class="rf-save-one">${trigger}${savedBefore(input)}</div>`
  // Nothing else is on this line: it is kept for what may come.
  return `<p class="rf-save-old" dir="auto">{% if old %}${savedBeforeText(input)}{% else %}&nbsp;{% endif %}</p>`
}

/** The source for a Notebase's save trigger, with or without a look at what was saved before. */
export function buildNotebaseSnippet(input: NotebaseSnippetInput): string {
  if (input.listField === null) {
    return [
      findCall(input, input.find?.expression ?? ""),
      // Not `found | first`, which gives "" for the nil a value is until it
      // arrives: the words would show before anything was found.
      input.find ? "{% assign old = found[0] %}\n" : "",
      input.save ? saveCall(input) : "",
      singleRow(input),
      "\n",
    ].join("")
  }

  const [headword, ...others] = input.itemKeys.map((key) => `{{ ${itemExpression(key)} }}`)
  const row = [
    `<div class="rf-save-row">`,
    // The span takes the room that is left, and gives it up to what was saved before.
    `  <b dir="auto">${headword ?? ""}</b><span dir="auto">${others.join(" ")}</span>${savedBefore(input)}`,
    ...(input.save
      ? [
          `  <button type="button" data-call="{{ save }}" data-call-group="${input.group}"></button>`,
        ]
      : []),
    `</div>`,
  ].join("\n")
  return [
    `{% assign items = ${formatFieldRef(input.listField)} | parse_json %}\n`,
    input.find?.itemKey
      ? `{% assign values = items | map: ${formatLiquidString(input.find.itemKey)} %}\n`
      : "",
    findCall(input, "values"),
    "{% for item in items %}\n",
    input.find
      ? `{% assign old = found | where: "value", ${input.find.expression} | first %}\n`
      : "",
    input.save ? saveCall(input) : "",
    `${row}\n`,
    "{% endfor %}\n",
    input.save && input.saveAll
      ? `<div class="rf-save-all"><button type="button" data-call-all="${input.group}"></button></div>\n`
      : "",
  ].join("")
}

/** A language's level, on a line that is there whether the reader has one or not. */
export function buildVocabProfileSnippet(lang: string, label: string): string {
  return `{% assign me = "vocab.profile" | call: lang: ${formatLiquidString(lang)} %}\n<p>{% if me.level %}${escapeLayoutLiteral(label)}${gapAfter(label)}{{ me.level }}{% else %}&nbsp;{% endif %}</p>\n`
}

/** A trigger that saves as an action does: each of its fields from the value given for it. */
export function buildActionSaveSnippet(
  actionId: string,
  fields: ReadonlyArray<{ fieldId: string; expression: string }>,
): string {
  const values = fields
    .map(({ fieldId, expression }) => `, ${argumentName(fieldId)}: ${expression}`)
    .join("")
  return `{% assign save = "action.save" | action: action: ${formatLiquidString(actionId)}${values} %}\n<button type="button" data-call="{{ save }}"></button>\n`
}

/** A trigger that adds a note to an Anki deck, its fields by the note type's names. */
export function buildAnkiSnippet(
  deck: string,
  type: string,
  fields: ReadonlyArray<{ ankiField: string; expression: string }>,
): string {
  const values = fields
    .map(({ ankiField, expression }) => `, ${argumentName(ankiField)}: ${expression}`)
    .join("")
  return `{% assign save = "anki.add" | action: deck: ${formatLiquidString(deck)}, type: ${formatLiquidString(type)}${values} %}\n<button type="button" data-call="{{ save }}"></button>\n`
}

/** A trigger that adds a word to a Maimemo notepad. */
export function buildMaimemoSnippet(notepadId: string, expression: string): string {
  return `{% assign save = "maimemo.add" | action: notepad: ${formatLiquidString(notepadId)}, word: ${expression} %}\n<button type="button" data-call="{{ save }}"></button>\n`
}
