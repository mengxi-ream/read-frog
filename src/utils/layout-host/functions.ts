import type { LayoutFunctionSpec } from "@read-frog/layout-engine/contract"

// The functions a custom action's layout may call: what a layout cannot do by
// itself, since it runs no script and reaches no network. Only these run, with
// the arguments named here, so a layout someone shares cannot send the
// reader's data anywhere. Each has one implementation
// (components/custom-action/layout-calls/functions.ts).
//
// The names and the argument names are in every saved layout: add a function
// or an optional argument, never rename or remove one.
//
// Only names are declared. What an argument may hold is checked where the
// function runs (utils/layout-calls/args.ts): the engine passes each on as
// the layout wrote it.

export const CUSTOM_ACTION_FUNCTIONS = {
  // The reader's level in a language (`lang`, such as "en"): `level`, and
  // `testedWords` when a vocabulary test placed them.
  "vocab.profile": { kind: "query", params: ["lang"] },
  // Which of `values` (one, or a list) the notes of the Notebase `notebase`
  // already hold in `column` (its first column when left out): a list of
  // `{ value, show }`, `show` being what the note has in the column `show`.
  // Ids, not names: a rename must not break a layout.
  "notebase.find": { kind: "query", params: ["notebase", "values"], optional: ["column", "show"] },
  // A note in the Notebase `notebase`; each field is a column's id.
  "notebase.add": { kind: "mutation", params: ["notebase"], fields: true },
  // Saves as the action `action` (its id) saves, to its default destination or
  // to `to` ("notebase", "anki" or "maimemo"); each field is the id of one of
  // its output fields.
  "action.save": { kind: "mutation", params: ["action"], optional: ["to"], fields: true },
  // A note of the type `type` in the Anki deck `deck`, by their names, as
  // AnkiConnect knows them; each field is one of the note type's.
  "anki.add": { kind: "mutation", params: ["deck", "type"], fields: true },
  // A word in the Maimemo notepad `notepad` (its id).
  "maimemo.add": { kind: "mutation", params: ["notepad", "word"] },
} as const satisfies Record<string, LayoutFunctionSpec>

export type CustomActionFunctionName = keyof typeof CUSTOM_ACTION_FUNCTIONS
