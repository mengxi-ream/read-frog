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
import { isAnnotationField } from "@/utils/layout-host/slots"
import { CARD_PLACES, describeCard, MARKED_CARDS, readCardSlots } from "./action-look"

// How Chat's model reads an AI action (`read_actions`) and changes one
// (`draft_action`): as its name, its instructions, the parts of its answer and
// one of two ready-made looks. It never sees or writes a layout: a layout is
// long, and one the model wrote could show the user anything.

type Field = SelectionToolbarCustomActionOutputField

/** The most output fields the server takes for one action. */
const MAX_PARTS = 32

/** An action as `read_actions` gives it to the model: all that `draft_action` can change. */
export function describeAction(action: ActionDefinition): string {
  const parts = action.outputSchema.map((field, index) => {
    const what = isSelectionOutputField(field)
      ? "(the selected text itself, which the action's AI does not write)"
      : field.description.trim() || "(no description)"
    // In another format, the card would have nothing it can draw.
    const format = isAnnotationField(field)
      ? " (JSON the card draws marks with labels of its own from: leave its format as it is, and put what it has no room for in a new part)"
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
  | { ok: true; action: ActionDefinition }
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

/** The action's instructions and message after the model's edits, each made in the one place it names. */
function editTexts(
  { systemPrompt, prompt, outputSchema }: ActionDefinition,
  edits: Record<string, unknown>[],
  problems: string[],
): Pick<ActionDefinition, "systemPrompt" | "prompt"> {
  for (const edit of edits) {
    const find = text(edit.find)?.trim() ?? ""
    const replace = text(edit.replace) ?? ""
    if (find === "") {
      if (replace.trim()) systemPrompt = `${systemPrompt.trimEnd()}\n${replace.trim()}`.trim()
      continue
    }
    const inInstructions = placesOf(find, systemPrompt)
    const inMessage = placesOf(find, prompt)
    const found = inInstructions.length + inMessage.length
    if (found === 1) {
      const put = (source: string, [start, end]: [number, number]) =>
        `${source.slice(0, start)}${replace}${source.slice(end)}`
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
  return { systemPrompt: systemPrompt.trim(), prompt }
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The parts with `field` right after the one named, or first for an empty name. */
function moveAfter(fields: Field[], field: Field, name: string, problems: string[]): Field[] {
  const others = fields.filter((candidate) => candidate !== field)
  if (name === "") return [field, ...others]
  const index = others.findIndex((candidate) => sameName(candidate.name, name))
  if (index === -1) {
    problems.push(
      `parts: there is no part named ${quote(name)} for ${quote(field.name)} to go after.`,
    )
    return fields
  }
  return others.toSpliced(index + 1, 0, field)
}

/** The parts after the model's changes, and the old names of those it renamed. */
function changeParts(
  outputSchema: readonly Field[],
  changes: Record<string, unknown>[],
  problems: string[],
): { fields: Field[]; renamed: string[] } {
  let fields = [...outputSchema]
  const renamed: string[] = []
  for (const change of changes) {
    const name = text(change.name)?.trim()
    if (!name) {
      problems.push("parts: each needs the `name` of a part.")
      continue
    }
    const field = fields.find((candidate) => sameName(candidate.name, name))
    const description = text(change.description)?.trim()
    const newName = text(change.new_name)?.trim()
    if (change.remove === true) {
      if (field) fields = fields.filter((candidate) => candidate !== field)
      else
        problems.push(
          `parts: there is no part named ${quote(name)} to remove. The parts are ${fields.map((candidate) => quote(candidate.name)).join(", ")}.`,
        )
      continue
    }
    let next: Field
    if (field) {
      if (description && isAnnotationField(field)) {
        problems.push(
          `parts: ${quote(field.name)} is JSON the card draws its marks from, and has to stay that. Leave it out of \`parts\`, and put other text in a new part; or remove it, if the user no longer wants the marks.`,
        )
        continue
      }
      next = {
        ...field,
        ...(newName && { name: newName }),
        ...(description && !isSelectionOutputField(field) && { description }),
      }
      if (next.name !== field.name) renamed.push(field.name)
      fields = fields.map((candidate) => (candidate === field ? next : candidate))
    } else {
      if (!description) {
        problems.push(
          `parts: ${quote(name)} is new, so it needs a \`description\` of what the action's AI writes in it.`,
        )
        continue
      }
      next = createOutputSchemaField(newName || name, "string", description)
      fields = [...fields, next]
    }
    const after = text(change.after)?.trim()
    if (after !== undefined) fields = moveAfter(fields, next, after, problems)
  }

  if (getModelOutputFields(fields).length === 0) {
    problems.push("parts: the answer needs at least one part.")
  }
  if (fields.length > MAX_PARTS) problems.push(`parts: an answer has at most ${MAX_PARTS} parts.`)
  for (const field of fields) {
    if (
      !HostedAiOutputFieldSchema.shape.name.safeParse(field.name).success ||
      LAYOUT_RESERVED_FIELD_NAMES.some((name) => name === field.name)
    ) {
      problems.push(`parts: ${quote(field.name)} is not a name a part can have. Use a short name.`)
    }
    if (fields.some((other) => other !== field && other.name === field.name)) {
      problems.push(`parts: two parts are named ${quote(field.name)}. Give each its own name.`)
    }
  }
  return { fields, renamed }
}

/**
 * The dictionary card for the parts there are now: each stays where it was,
 * but for those the model puts somewhere (`card`, a part's name by place).
 * Null when nothing is left for its heading or its main text.
 */
function buildCard(
  fields: readonly Field[],
  current: CardSlots,
  card: Record<string, unknown>,
  problems: string[],
): string | null {
  const slots = new Map<DictionarySlot, string>()
  for (const [slot, id] of Object.entries(current) as [DictionarySlot, string][]) {
    if (fields.some((field) => field.id === id)) slots.set(slot, id)
  }
  for (const [place, value] of Object.entries(card)) {
    const name = text(value)?.trim()
    if (!name || !Object.hasOwn(CARD_PLACES, place)) continue
    const field = fields.find((candidate) => sameName(candidate.name, name))
    if (!field) {
      problems.push(`card: there is no part named ${quote(name)} for \`${place}\`.`)
      continue
    }
    for (const [slot, id] of slots) if (id === field.id) slots.delete(slot)
    slots.set(CARD_PLACES[place as CardPlace], field.id)
  }
  return buildDictionaryLayout({ slots: Object.fromEntries(slots) })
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
 */
export function applyActionDraft(
  base: ActionDefinition,
  args: Readonly<Record<string, unknown>>,
): ActionDraftResult {
  const problems: string[] = []
  const name = text(args.name)?.trim() || base.name
  const icon = CURATED_ICON_OPTIONS.find((option) => option === args.icon) ?? base.icon
  const { systemPrompt, prompt } = editTexts(
    { ...base, systemPrompt: text(args.instructions)?.trim() || base.systemPrompt },
    records(args.edits),
    problems,
  )
  const { fields, renamed } = changeParts(base.outputSchema, records(args.parts), problems)

  const cardSlots = readCardSlots(base.layout)
  let { layout } = base
  const placed = isRecord(args.card) ? args.card : null
  if (placed) {
    const card = buildCard(fields, cardSlots ?? {}, placed, problems)
    if (card === null) {
      const missing = ["heading", "main"].filter((place) => !text(placed[place]))
      problems.push(
        `card: it needs the name of a part in ${missing.map((place) => `\`${place}\``).join(" and ") || "`heading` and `main`"}. Add one in \`parts\` if none fits.`,
      )
    }
    layout = card ?? layout
  } else if (args.list === true) {
    layout = DEFAULT_LAYOUT
  } else if (cardSlots) {
    layout = buildCard(fields, cardSlots, {}, problems) ?? DEFAULT_LAYOUT
  } else if (MARKED_CARDS.some((build) => build(base.outputSchema) === layout)) {
    layout = MARKED_CARDS.flatMap((build) => build(fields) ?? [])[0] ?? DEFAULT_LAYOUT
  } else {
    for (const oldName of renamed.filter((old) => layout?.includes(old))) {
      problems.push(
        `parts: the action's card has a design of its own that shows ${quote(oldName)} by its name, so the part cannot be renamed here. Leave its name as it is, and tell the user that they can rename it in Read Frog's options.`,
      )
    }
  }

  if (!name) problems.push("name: a new action needs one.")
  if (!base.name && !systemPrompt) problems.push("instructions: a new action needs them.")
  const action: ActionDefinition = {
    id: base.id,
    name,
    icon,
    systemPrompt,
    prompt,
    outputSchema: fields,
    ...(layout !== undefined && { layout }),
  }
  // What the user's own action had before is theirs.
  const before = new Set(unknownTokens(textsOf(base)))
  const unknown = unknownTokens(textsOf(action)).filter((token) => !before.has(token))
  if (unknown.length > 0) {
    problems.push(`There is no ${unknown.join(", ")}. Use only ${TOKENS.join(", ")}.`)
  }
  if (!readsText(textsOf(action)) && (!base.name || readsText(textsOf(base)))) {
    problems.push("The action must read the selected text: keep {{selection}} in it.")
  }

  return problems.length > 0 ? { ok: false, problems } : { ok: true, action }
}
