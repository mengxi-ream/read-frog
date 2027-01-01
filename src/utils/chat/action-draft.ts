import type { DictionarySlot } from "@read-frog/layout-engine/presets"
import type { CardPlace, CardSlots } from "./action-look"
import type { ActionDefinition } from "./action-version"
import type { SelectionToolbarCustomActionOutputField } from "@/types/config/selection-toolbar"
import { HostedAiOutputFieldSchema } from "@read-frog/api-contract"
import { LAYOUT_RESERVED_FIELD_NAMES } from "@read-frog/layout-engine/contract"
import { buildDictionaryLayout, DEFAULT_LAYOUT } from "@read-frog/layout-engine/presets"
import {
  createOutputSchemaField,
  CURATED_ICON_OPTIONS,
  getModelOutputFields,
  getSelectionToolbarCustomActionTokenCellText,
  isSelectionOutputField,
  SELECTION_TOOLBAR_CUSTOM_ACTION_TOKENS,
} from "@/utils/constants/custom-action"
import { resolveActionLayout } from "@/utils/layout-host/resolve"
import { isAnnotationField, isCardJsonField } from "@/utils/layout-host/slots"
import {
  CARD_PLACES,
  describeCard,
  drawsJson,
  isNamedIn,
  MARKED_CARDS,
  readCardSlots,
} from "./action-look"

// How Chat's model reads an AI action (`read_actions`) and changes one
// (`draft_action`): as its name, its instructions, the parts of its answer and
// one of two ready-made looks. It never sees or writes a layout: a layout is
// long, and one the model wrote could show the user anything.

type Field = SelectionToolbarCustomActionOutputField

/** The most output fields the server takes for one action. */
const MAX_PARTS = 32

/** An action as `read_actions` gives it to the model: all that `draft_action` can change but its icon. */
export function describeAction(action: ActionDefinition): string {
  const parts = action.outputSchema.map((field, index) => {
    const what = isSelectionOutputField(field)
      ? "(the selected text itself, which the action's AI does not write)"
      : field.description.trim() || "(no description)"
    const format = isAnnotationField(field)
      ? // In another format, the card would have nothing it can draw.
        " (JSON the card draws marks with labels of its own from: leave its format as it is, and put what it has no room for in a new part)"
      : field.type === "number"
        ? " (always a number: for words, remove it and add a part with another name)"
        : ""
    return `${index + 1}. ${JSON.stringify(field.name)}${format}: ${what}`
  })
  return [
    `Name: ${JSON.stringify(action.name)}`,
    `Look: ${describeCard(action)}`,
    `Instructions, for the action's own AI and not for you. Change them with \`edits\`.\n<instructions>\n${action.systemPrompt}\n</instructions>`,
    `The message its AI gets with each text:\n<message>\n${action.prompt}\n</message>`,
    `The parts of its answer, each with its description. Change, remove and add them with \`parts\`.\n${parts.join("\n")}`,
  ].join("\n\n")
}

export type ActionDraftResult =
  /** `dropped`: the names of the parts that went with the card that drew them, which no one asked for. */
  | { ok: true; action: ActionDefinition; dropped: string[] }
  /** What the model has to do differently, a line each. */
  | { ok: false; problems: string[] }

const quote = (value: string) =>
  JSON.stringify(value.length > 80 ? `${value.slice(0, 80)}…` : value)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function records(value: unknown): Record<string, unknown>[] {
  return (Array.isArray(value) ? value : [value]).filter(isRecord)
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined
}

/** From how long on a passage is also known by its two ends, and how much of each is compared. */
const LONG_PASSAGE = 120
const PASSAGE_END = 40

/**
 * Each place `find` stands in `source`, as where it starts and ends. A model
 * asked to copy a long passage now and then slips by a word, and the edit it
 * makes is right all the same: a long one is also found by its two ends, when
 * what is between them is about as long.
 */
function placesOf(find: string, source: string): [start: number, end: number][] {
  const startsOf = (piece: string): number[] => {
    const starts: number[] = []
    for (let at = source.indexOf(piece); at !== -1; at = source.indexOf(piece, at + piece.length)) {
      starts.push(at)
    }
    return starts
  }
  const exact = startsOf(find).map((at): [number, number] => [at, at + find.length])
  if (exact.length > 0 || find.length < LONG_PASSAGE) return exact
  const starts = startsOf(find.slice(0, PASSAGE_END))
  const ends = startsOf(find.slice(-PASSAGE_END)).map((at) => at + PASSAGE_END)
  return starts.flatMap((start) =>
    ends
      .filter((end) => Math.abs(end - start - find.length) <= find.length / 10)
      .map((end): [number, number] => [start, end]),
  )
}

/**
 * What goes in the place of `find`, which is looked for without the white space
 * around it. That stays in the text, so where `replace` has the same around it,
 * as a model copies it into both, it would be there twice.
 */
function withoutSpaceOf(find: string, replace: string): string {
  const before = find.slice(0, find.length - find.trimStart().length)
  const after = find.slice(find.trimEnd().length)
  return replace.slice(
    replace.startsWith(before) ? before.length : 0,
    replace.endsWith(after) ? replace.length - after.length : undefined,
  )
}

/** The text without what is from `start` to `end`: a line taken out whole goes with its line break. */
function cutOut(source: string, start: number, end: number): string {
  const [before, after] = [source.slice(0, start), source.slice(end)]
  if (before === "" || before.endsWith("\n")) {
    if (after.startsWith("\n")) return before + after.slice(1)
    if (after === "") return before.slice(0, -1)
  }
  return before + after
}

/** The action's instructions and message after the model's edits, each made in the one place it names. */
function editTexts(
  { systemPrompt, prompt, outputSchema }: ActionDefinition,
  edits: Record<string, unknown>[],
  problems: string[],
): Pick<ActionDefinition, "systemPrompt" | "prompt"> {
  for (const edit of edits) {
    const given = text(edit.find) ?? ""
    const find = given.trim()
    const replace = withoutSpaceOf(given, text(edit.replace) ?? "")
    if (find === "") {
      const added = replace.trim()
      const lines = systemPrompt.split("\n").map((line) => line.trim())
      // Starting over, a model adds again what that alone has brought back.
      if (added && !added.split("\n").every((line) => lines.includes(line.trim()))) {
        systemPrompt += systemPrompt && !systemPrompt.endsWith("\n") ? `\n${added}` : added
      }
      continue
    }
    const inInstructions = placesOf(find, systemPrompt)
    const inMessage = placesOf(find, prompt)
    const found = inInstructions.length + inMessage.length
    if (found === 1) {
      const put = (source: string, [start, end]: [number, number]) =>
        replace.trim()
          ? `${source.slice(0, start)}${replace}${source.slice(end)}`
          : cutOut(source, start, end)
      if (inInstructions[0]) systemPrompt = put(systemPrompt, inInstructions[0])
      else prompt = put(prompt, inMessage[0]!)
      continue
    }
    const part = outputSchema.find(
      ({ description }) =>
        description.includes(find) || (description.trim() && find.includes(description.trim())),
    )
    problems.push(
      found > 1
        ? `edits: ${quote(find)} is in the instructions ${found} times. Copy more of the text around the one you mean.`
        : part
          ? `edits: ${quote(find)} is not in the instructions: it is the description of the part ${quote(part.name)}. Change or remove that part in \`parts\`.`
          : `edits: ${quote(find)} is not in the instructions. Copy it from them exactly.`,
    )
  }
  return { systemPrompt, prompt }
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * What the model is told of a part whose text is not its to describe; none for
 * any other part.
 */
function fixedText(field: Field): string | undefined {
  if (isSelectionOutputField(field)) {
    return `parts: ${quote(field.name)} is the selected text itself, which no AI writes. Leave out its \`description\`, or put other text in a new part with another name.`
  }
  if (isAnnotationField(field)) {
    return `parts: ${quote(field.name)} is JSON the card draws its marks from, and has to stay that. Leave out its \`description\`, and put other text in a new part with another name; or remove it, if the user no longer wants the marks.`
  }
  return undefined
}

/**
 * The part of this name. Two have it while a call that gives one the name of
 * another has yet to remove or rename that one: the model then means the one
 * that had it in `before`, the parts as they were given to it.
 */
function findPart(
  name: string,
  fields: readonly Field[],
  before: readonly Field[],
): Field | undefined {
  const named = fields.filter((field) => sameName(field.name, name))
  const had = before.find((field) => sameName(field.name, name))
  return named.find(({ id }) => id === had?.id) ?? named[0]
}

/** The parts with `field` right after the one named, or first for an empty name. */
function moveAfter(
  fields: Field[],
  field: Field,
  name: string,
  before: readonly Field[],
  problems: string[],
): Field[] {
  const others = fields.filter((candidate) => candidate !== field)
  if (name === "") return [field, ...others]
  const target = findPart(name, others, before)
  if (!target) {
    problems.push(
      `parts: there is no part named ${quote(name)} for ${quote(field.name)} to go after.`,
    )
    return fields
  }
  return others.toSpliced(others.indexOf(target) + 1, 0, field)
}

/**
 * The part of this name the action had before, as the newest of `history` with
 * one has it: taken out and asked for again, it is the same part, with its id,
 * which its links and its place on the card go by. None when it is still there
 * under another name.
 */
function findPartBack(
  name: string,
  fields: readonly Field[],
  history: readonly ActionDefinition[],
): Field | undefined {
  const had = history
    .flatMap((action) => action.outputSchema)
    .find((field) => sameName(field.name, name))
  return fields.some(({ id }) => id === had?.id) ? undefined : had
}

/**
 * The ids of all the parts the action has had, in one order: that of the newest
 * of `history`, where each part it lacks is right behind the one it was behind
 * before. So two that were never there together have an order too.
 */
function orderOfAll(history: readonly ActionDefinition[]): string[] {
  return history.reduceRight<string[]>((before, { outputSchema }) => {
    const order = outputSchema.map(({ id }) => id)
    for (const [index, id] of before.entries()) {
      if (!order.includes(id)) order.splice(order.indexOf(before[index - 1]!) + 1, 0, id)
    }
    return order
  }, [])
}

/** The parts with one that comes back in its old place. */
function putBack(
  fields: readonly Field[],
  back: Field,
  history: readonly ActionDefinition[],
): Field[] {
  const order = orderOfAll(history)
  const wasBefore = new Set(order.slice(0, order.indexOf(back.id)))
  return fields.toSpliced(fields.findLastIndex(({ id }) => wasBefore.has(id)) + 1, 0, back)
}

interface ChangedParts {
  fields: Field[]
  /** The old names of those the model renamed. */
  renamed: string[]
  /** Those the action had before and has again. */
  back: Field[]
}

/** The parts after the model's changes. `history` is how the action was, newest first. */
function changeParts(
  outputSchema: readonly Field[],
  changes: Record<string, unknown>[],
  history: readonly ActionDefinition[],
  problems: string[],
): ChangedParts {
  let fields = [...outputSchema]
  const renamed: string[] = []
  const back: Field[] = []
  for (const change of changes) {
    const name = text(change.name)?.trim()
    if (!name) {
      problems.push("parts: each needs the `name` of a part.")
      continue
    }
    const field = findPart(name, fields, outputSchema)
    const description = text(change.description)?.trim()
    const newName = text(change.new_name)?.trim()
    if (change.remove === true) {
      if (field) fields = fields.filter((candidate) => candidate !== field)
      // Where this starts from before the last version, what only that one had is out already.
      else if (!history[1]?.outputSchema.some((had) => sameName(had.name, name)))
        problems.push(
          `parts: there is no part named ${quote(name)} to remove. The parts are ${fields.map((candidate) => quote(candidate.name)).join(", ")}.`,
        )
      continue
    }
    const partBack = field ? undefined : findPartBack(name, fields, history)
    const old = field ?? partBack
    const fixed =
      old && description && description !== old.description.trim() ? fixedText(old) : undefined
    if (fixed) {
      problems.push(fixed)
      continue
    }
    if (!old && !description) {
      problems.push(
        `parts: ${quote(name)} is new, so it needs a \`description\` of what the action's AI writes in it.`,
      )
      continue
    }
    const next: Field = old
      ? { ...old, ...(newName && { name: newName }), ...(description && { description }) }
      : createOutputSchemaField(newName || name, "string", description)
    if (field) {
      if (next.name !== field.name) renamed.push(field.name)
      fields = fields.map((candidate) => (candidate === field ? next : candidate))
    } else if (partBack) {
      fields = putBack(fields, next, history)
      back.push(next)
    } else {
      fields = [...fields, next]
    }
    const after = text(change.after)?.trim()
    if (after !== undefined) fields = moveAfter(fields, next, after, outputSchema, problems)
  }

  if (fields.length > MAX_PARTS && fields.length > outputSchema.length) {
    problems.push(`parts: an answer has at most ${MAX_PARTS} parts.`)
  }
  const had = history.flatMap((action) => action.outputSchema)
  for (const [index, field] of fields.entries()) {
    if (fields.slice(0, index).some((other) => other.name === field.name)) {
      problems.push(`parts: two parts are named ${quote(field.name)}. Give each its own name.`)
    }
    // An action on the user's own AI may have names that Built-in AI does not take.
    if (had.some(({ id, name }) => id === field.id && name === field.name)) continue
    if (
      !HostedAiOutputFieldSchema.shape.name.safeParse(field.name).success ||
      LAYOUT_RESERVED_FIELD_NAMES.some((name) => name === field.name)
    ) {
      problems.push(`parts: ${quote(field.name)} is not a name a part can have. Use a short name.`)
    }
  }
  return { fields, renamed, back }
}

/**
 * The marks that went with this sentence when it left the dictionary card, for
 * when it is back. None while the card has it: its marks are there, or the user
 * took them out. None either when another of the parts has their name by now.
 */
function marksOn(
  sentenceId: string,
  fields: readonly Field[],
  [base, ...earlier]: readonly ActionDefinition[],
): Field | undefined {
  const sentenceOf = (action: ActionDefinition | undefined) =>
    readCardSlots(action?.layout)?.context
  if (sentenceOf(base) === sentenceId) return undefined
  const had = earlier.find((action) => sentenceOf(action) === sentenceId)
  const marks = had?.outputSchema.find(({ id }) => id === readCardSlots(had.layout)?.contextTerm)
  return fields.some(({ name }) => name === marks?.name) ? undefined : marks
}

/**
 * The dictionary card for the parts there are now, and those parts: each in its
 * place (`current`), but for those the model puts somewhere (`card`, a part's
 * name by place). Null when there is none for its heading or its main text.
 */
function buildCard(
  fields: Field[],
  current: CardSlots,
  card: Record<string, unknown>,
  history: readonly ActionDefinition[],
  problems: string[],
): { layout: string; fields: Field[] } | null {
  const slots = new Map(Object.entries(current) as [DictionarySlot, string][])
  for (const [place, value] of Object.entries(card)) {
    const name = text(value)?.trim()
    if (!name || !Object.hasOwn(CARD_PLACES, place)) continue
    const field = fields.find((candidate) => sameName(candidate.name, name))
    if (!field) {
      problems.push(`card: there is no part named ${quote(name)} for \`${place}\`.`)
      continue
    }
    if (isCardJsonField(field)) {
      const held = isAnnotationField(field) ? "marks" : "list of words"
      problems.push(
        `card: ${quote(field.name)} is the JSON of a card's ${held}, which \`${place}\` can't show. Name another part.`,
      )
      continue
    }
    for (const [slot, id] of slots) if (id === field.id) slots.delete(slot)
    slots.set(CARD_PLACES[place as CardPlace], field.id)
  }
  const marks = slots.has("contextTerm")
    ? undefined
    : marksOn(slots.get("context") ?? "", fields, history)
  if (marks) {
    slots.set("contextTerm", marks.id)
    fields = putBack(fields, marks, history)
  }
  const layout = buildDictionaryLayout({ slots: Object.fromEntries(slots) })
  return layout === null ? null : { layout, fields }
}

/**
 * Whether a list is the dictionary card again that it was before: a part comes
 * back that was a card's heading or its main text, and one of the two has been
 * missing since the last card. A list that has had both since is one that the
 * user asked for.
 */
function isCardAgain(back: readonly Field[], history: readonly ActionDefinition[]): boolean {
  const cards = history.map(({ layout }) => {
    const slots = readCardSlots(layout)
    return slots && [slots.term, slots.definition]
  })
  const last = cards.findIndex((needed) => needed !== null)
  return (
    back.some(({ id }) => cards.some((needed) => needed?.includes(id))) &&
    history
      .slice(0, last)
      .every(({ outputSchema }) =>
        cards[last]!.some((id) => !outputSchema.some((field) => field.id === id)),
      )
  )
}

/**
 * The part in each place of the dictionary card, of those there are now. One
 * goes back to the place it last had on a card when it comes back itself, when
 * the part that took the place is gone, or when the card comes back (`isAgain`).
 */
function placesOnCard(
  fields: readonly Field[],
  back: readonly Field[],
  isAgain: boolean,
  history: readonly ActionDefinition[],
): CardSlots {
  const isIn = (parts: readonly Field[], id: string) => parts.some((part) => part.id === id)
  const now = readCardSlots(history[0]?.layout) ?? {}
  const slots: CardSlots = {}
  const cards = history.flatMap((action) => Object.entries(readCardSlots(action.layout) ?? {}))
  for (const [slot, id] of cards as [DictionarySlot, string][]) {
    if (slots[slot] || Object.values(slots).includes(id) || !isIn(fields, id)) continue
    const holder = now[slot]
    if (holder === id || isAgain || isIn(back, id) || (holder && !isIn(fields, holder))) {
      slots[slot] = id
    }
  }
  return slots
}

/** The action's look for the parts there are now, and those parts, with the marks the look draws. */
function changeLook(
  base: ActionDefinition,
  args: Readonly<Record<string, unknown>>,
  { fields, renamed, back }: ChangedParts,
  history: readonly ActionDefinition[],
  problems: string[],
): { layout: string | undefined; fields: Field[] } {
  const { layout } = base
  const isList = resolveActionLayout(base) === DEFAULT_LAYOUT
  const isAgain = isList && isCardAgain(back, history)
  const slots = placesOnCard(fields, back, isAgain, history)

  // Models pass an empty one with `list`, too.
  const placed = isRecord(args.card) && Object.values(args.card).some(text) ? args.card : null
  if (placed) {
    const card = buildCard(fields, slots, placed, history, problems)
    if (card) return card
    const missing = ["heading", "main"].filter((place) => !text(placed[place]))
    problems.push(
      `card: it needs the name of a part in ${missing.map((place) => `\`${place}\``).join(" and ") || "`heading` and `main`"}. Add one in \`parts\` if none fits.`,
    )
    return { layout, fields }
  }
  if (args.list === true) return { layout: DEFAULT_LAYOUT, fields }
  if (isAgain || readCardSlots(layout)) {
    return buildCard(fields, slots, {}, history, problems) ?? { layout: DEFAULT_LAYOUT, fields }
  }
  // The marks of a text are drawn by a card made for them, which comes back with them.
  const marksAreBack = isList && back.some(isAnnotationField)
  if (marksAreBack || MARKED_CARDS.some((build) => build(base.outputSchema) === layout)) {
    const marked = MARKED_CARDS.flatMap((build) => build(fields) ?? [])[0]
    return { layout: marked ?? DEFAULT_LAYOUT, fields }
  }
  for (const oldName of renamed.filter((old) => !isList && isNamedIn(layout ?? "", old))) {
    problems.push(
      `parts: the action's card has a design of its own that shows ${quote(oldName)} by its name, so the part cannot be renamed here. Leave its name as it is, and tell the user that they can rename it in Read Frog's options.`,
    )
  }
  return { layout, fields }
}

const TOKENS = SELECTION_TOOLBAR_CUSTOM_ACTION_TOKENS.map(
  getSelectionToolbarCustomActionTokenCellText,
)

/** What stands in double braces and looks like a token but is none. `{{c1::…}}` is a cloze's. */
function unknownTokens(texts: readonly string[]): string[] {
  const written = texts.flatMap((value) => value.match(/\{\{\s*[a-z]\w*\s*\}\}/gi) ?? [])
  return [...new Set(written)].filter((token) => !TOKENS.includes(token))
}

const textsOf = ({ systemPrompt, prompt, outputSchema }: ActionDefinition) => [
  systemPrompt,
  prompt,
  ...outputSchema.map((field) => field.description),
]

/** Whether the action's AI is given the text the user selects, or the paragraph it is in. */
const readsText = (texts: readonly string[]) =>
  texts.some((value) => ["selection", "paragraphs"].some((token) => value.includes(`{{${token}}}`)))

/**
 * The action with the model's changes (`draft_action`'s arguments) made in it,
 * or what is wrong with them. Whatever the arguments leave out stays as it was.
 * `earlier` is how else the action has been in the chat, newest first: a part
 * that is not in `base` and is asked for again comes back from there.
 */
export function applyActionDraft(
  base: ActionDefinition,
  args: Readonly<Record<string, unknown>>,
  earlier: readonly ActionDefinition[] = [],
): ActionDraftResult {
  const problems: string[] = []
  const name = text(args.name)?.trim() || base.name
  const icon = CURATED_ICON_OPTIONS.find((option) => option === args.icon) ?? base.icon
  const { systemPrompt, prompt } = editTexts(
    { ...base, systemPrompt: text(args.instructions)?.trim() || base.systemPrompt },
    records(args.edits),
    problems,
  )
  const history = [base, ...earlier]
  const parts = changeParts(base.outputSchema, records(args.parts), history, problems)
  const { layout, fields } = changeLook(base, args, parts, history, problems)

  // Marks and a list of words are JSON, which any other card would show as it
  // is: they go with the card that drew them. Where the user had them in a
  // list before, they stay.
  const dropped = fields.filter(
    (field) =>
      isCardJsonField(field) &&
      !drawsJson(layout, field.id) &&
      (drawsJson(base.layout, field.id) || !base.outputSchema.some(({ id }) => id === field.id)),
  )
  const outputSchema = fields.filter((field) => !dropped.includes(field))
  if (getModelOutputFields(outputSchema).length === 0) {
    problems.push("parts: the answer needs at least one part.")
  }

  if (!name) problems.push("name: a new action needs one.")
  if (!base.name && !systemPrompt) problems.push("instructions: a new action needs them.")
  const action: ActionDefinition = {
    id: base.id,
    name,
    icon,
    systemPrompt,
    prompt,
    outputSchema,
    ...(layout !== undefined && { layout }),
  }
  // What the user's own action had before is theirs.
  const before = new Set(unknownTokens(history.flatMap(textsOf)))
  const unknown = unknownTokens(textsOf(action)).filter((token) => !before.has(token))
  if (unknown.length > 0) {
    problems.push(`There is no ${unknown.join(", ")}. Use only ${TOKENS.join(", ")}.`)
  }
  if (!readsText(textsOf(action)) && (!base.name || readsText(textsOf(base)))) {
    problems.push("The action must read the selected text: keep {{selection}} in it.")
  }

  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, action, dropped: dropped.map((field) => field.name) }
}
