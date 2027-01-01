// What a layout gives a function, made into what the function takes. The
// layout engine passes every argument on as the layout wrote it, and only
// leaves out one that is nil or blank text: what a layout's Liquid makes may
// be a list, an object or anything else. Which of that Read Frog takes is
// decided here, once, so every function takes the same and a new type is
// added in one place.

/** The most items of a list that are asked about; the rest are left out. */
export const LAYOUT_LIST_MAX_ITEMS = 200

type Scalar = string | number

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== ""
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

/** One text, as an id, a name or a word is: a number is written out, anything else is none. */
export function textArg(value: unknown): string | undefined {
  if (isText(value)) return value
  return isNumber(value) ? String(value) : undefined
}

/**
 * The texts and numbers to ask about: one of them alone is a list of one.
 * Blank text and anything else is left out, so a list may come back empty.
 */
export function listArg(value: unknown): Scalar[] {
  return (Array.isArray(value) ? value : [value])
    .filter((item): item is Scalar => isText(item) || isNumber(item))
    .slice(0, LAYOUT_LIST_MAX_ITEMS)
}

/** What a field of a note may hold: text, a number, true or false. Anything else is none. */
export function fieldArg(value: unknown): Scalar | boolean | undefined {
  return isText(value) || isNumber(value) || typeof value === "boolean" ? value : undefined
}

/**
 * A call's fields that a note may hold: its arguments but the function's own
 * (`own`), each as `fieldArg` takes it. None left means nothing to save.
 */
export function fieldArgs(
  args: Readonly<Record<string, unknown>>,
  own: readonly string[],
): Record<string, Scalar | boolean> {
  return Object.fromEntries(
    Object.entries(args).flatMap(([name, raw]) => {
      const value = own.includes(name) ? undefined : fieldArg(raw)
      return value === undefined ? [] : [[name, value]]
    }),
  )
}

/**
 * What a layout is shown of a note's cell: text or a number. A cell of
 * another kind (a picture, a recording, a checkbox) is as if it were empty: a
 * layout would print it as `[object Object]` or `true`.
 */
export function shownValue(value: unknown): Scalar | undefined {
  return isText(value) || isNumber(value) ? value : undefined
}
