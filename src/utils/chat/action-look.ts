import type { DictionarySlot } from "@read-frog/layout-engine/presets"
import type { ActionDefinition } from "./action-version"
import { formatFieldRef } from "@read-frog/layout-engine/contract"
import { DEFAULT_LAYOUT, DICTIONARY_SLOTS } from "@read-frog/layout-engine/presets"
import { buildSentenceAnalysisWordsActionLayout } from "@/utils/constants/custom-action-templates"
import { resolveActionLayout } from "@/utils/layout-host/resolve"
import {
  buildDictionaryCard,
  buildImproveWritingActionLayout,
  buildSentenceAnalysisActionLayout,
} from "@/utils/layout-host/slots"

// What the card of an AI action looks like, read back from its layout: Read
// Frog's own cards are known by their text, and by the parts they are built for.

type Look = Pick<ActionDefinition, "layout" | "outputSchema">

/** The places of the dictionary card, by the names the model puts a part in them with. */
export const CARD_PLACES = {
  heading: "term",
  pronunciation: "phonetic",
  word_class: "partOfSpeech",
  level: "difficulty",
  main: "definition",
  example: "context",
  example_translation: "contextTranslation",
  tips: "memoryTips",
} as const satisfies Record<string, DictionarySlot>
export type CardPlace = keyof typeof CARD_PLACES

export type CardSlots = Partial<Record<DictionarySlot, string>>

const SLOT_ASSIGNMENT = /\bwhen "([^"]+)" -%\}\{%- assign (\w+) =/g

/** The variable the dictionary card reads each slot into, as this version of it is written. */
function slotVariables(): Map<string, DictionarySlot> {
  const layout =
    buildDictionaryCard(
      Object.fromEntries(DICTIONARY_SLOTS.map((slot) => [slot, `slot:${slot}`])),
    ) ?? ""
  return new Map(
    [...layout.matchAll(SLOT_ASSIGNMENT)].map(([, id, variable]) => [
      variable!,
      id!.slice("slot:".length) as DictionarySlot,
    ]),
  )
}

/** A card this version builds, but for what it says of the ways its texts run. */
function withoutDirections(built: string): string {
  return built
    .replace(/<span dir="[^"]*">(.*?)<\/span>/g, "$1")
    .replace(/ dir="[^"]*"/g, "")
    // The style sheet: rules about direction, one to a line, then what is left in others.
    .replace(/^.*:dir\(.*\n/gm, "")
    .replace(/unicode-bidi:[a-z]+;|inset-inline-start:0;/g, "")
    .replaceAll("-inline-start:", "-left:")
}

/** What the style sheets of the cards below say of it, each of them once. */
const OLD_DIRECTION_STYLES = [
  ".rf-sa-sentence:dir(rtl) .rf-t{background-position-x:100%}\n",
  ".rf-sa-sentence:dir(rtl) .rf-bk>svg{transform:scaleX(-1)}\n",
  "inset-inline-start:0;",
]

/**
 * A card that layout-engine 0.13 or older built, which people have saved, but for what it says of
 * that. It says no more than this, so any other direction in a card was set by hand.
 */
function withoutOldDirections(saved: string): string {
  return OLD_DIRECTION_STYLES.reduce((card, style) => card.replace(style, ""), saved)
    .replace(
      /(<p class="rf-(?:sa-sentence|sa-translation|iw-src|iw-sum|iw-imp-t)") dir="auto"/g,
      "$1",
    )
    .replaceAll("-inline-start:", "-left:")
}

/**
 * Whether a layout is the card Read Frog builds, as this version does or as earlier ones did, and
 * not one changed by hand.
 */
function isOwnCard(layout: string, built: string | null): boolean {
  return (
    built !== null &&
    (layout === built || withoutOldDirections(layout) === withoutDirections(built))
  )
}

/**
 * The part in each slot of the dictionary card, by its id; null for any other
 * layout, one the user changed by hand included. A card is Read Frog's own
 * only when building it from what it was read as gives the same card again:
 * see `isOwnCard`.
 */
export function readCardSlots(layout: string | undefined): CardSlots | null {
  if (!layout) return null
  const variables = slotVariables()
  const slots: CardSlots = {}
  for (const [, id, variable] of layout.matchAll(SLOT_ASSIGNMENT)) {
    const slot = variables.get(variable!)
    if (slot) slots[slot] = id!
  }
  return isOwnCard(layout, buildDictionaryCard(slots)) ? slots : null
}

/**
 * Whether the code of a layout names the part, as a word of its own or in
 * quotes. The engine's own analysis (`analyzeLayout`) is exact, but would bring
 * its parser into the background script.
 */
export function isNamedIn(layout: string, name: string): boolean {
  const code = Array.from(layout.matchAll(/\{[{%]-?(.*?)-?[%}]\}/gs), ([, inside]) => inside).join(
    "\n",
  )
  // With its dot, so that a key of something else, as in `f.name`, is not the
  // part "name". Not a word before a colon either: that is a filter's name or
  // one of its arguments' (`| default: x`, `| call: lang: "en"`), no part.
  const words: readonly string[] =
    code.match(/\.?[\w?\u0080-\uFFFF-]+(?![\w?\u0080-\uFFFF-])(?!\s*:)/g) ?? []
  return (
    words.includes(name) ||
    [formatFieldRef(name), `"${name}"`, `'${name}'`].some((quoted) => code.includes(quoted))
  )
}

/**
 * The names of the parts the action's card has no place for. A layout that goes
 * through all the fields shows any part, a new one included; one the user wrote
 * may name its parts one by one.
 */
export function partsNotShown({ layout, outputSchema }: Look): string[] {
  const source = resolveActionLayout({ layout })
  if (/\bctx\s*(?:\.\s*fields\b|\[\s*["']fields["'])/.test(source)) return []
  return outputSchema.map((field) => field.name).filter((name) => !isNamedIn(source, name))
}

/** How the card shows an answer: its look, and its parts where the look puts them. */
export function describeCard({ layout, outputSchema }: Look): string {
  const names = outputSchema.map((field) => JSON.stringify(field.name)).join(", ")
  const source = resolveActionLayout({ layout })
  if (source === DEFAULT_LAYOUT) {
    return `list: ${names}, one under the other in this order, each under its name in small letters`
  }
  const slots = readCardSlots(source)
  if (!slots) return `a design of its own, made for this action. Its parts are ${names}`
  const places = Object.entries(CARD_PLACES).flatMap(([place, slot]) => {
    const field = outputSchema.find((candidate) => candidate.id === slots[slot])
    return field ? [`${JSON.stringify(field.name)} in ${place}`] : []
  })
  const placed = new Set(Object.values(slots))
  const rest = outputSchema.filter((field) => !placed.has(field.id))
  return `card: ${places.join(", ")}${
    rest.length > 0
      ? `; then ${rest.map((field) => JSON.stringify(field.name)).join(", ")}, each under its name`
      : ""
  }`
}

/**
 * The cards of Sentence Analysis and Improve Writing, which mark up the text.
 * The one that lists the sentence's words too comes first: it is the card for
 * parts that have the words, which Sentence Analysis's own would show as JSON.
 */
export const MARKED_CARDS = [
  buildSentenceAnalysisWordsActionLayout,
  buildSentenceAnalysisActionLayout,
  buildImproveWritingActionLayout,
]

/** Which of `MARKED_CARDS` an action has; -1 for none of them. */
export function findMarkedCard({ layout, outputSchema }: Look): number {
  const source = resolveActionLayout({ layout })
  return MARKED_CARDS.findIndex((build) => isOwnCard(source, build(outputSchema)))
}

/**
 * A card of Read Frog's own as this version builds it, so that one saved from an
 * earlier version is equal to it. Any other layout is the user's, and stays as it is.
 */
export function currentLayout({ layout, outputSchema }: Look): string {
  const source = resolveActionLayout({ layout })
  const slots = readCardSlots(source)
  const marked = MARKED_CARDS[findMarkedCard({ layout, outputSchema })]
  return (slots ? buildDictionaryCard(slots) : marked?.(outputSchema)) ?? source
}

/**
 * Whether a card draws what a field of JSON holds (`isCardJsonField`: a card's
 * marks, a list of words), where another would show the user the JSON. One the
 * user wrote may.
 */
export function drawsJson(layout: string | undefined, fieldId: string): boolean {
  const source = resolveActionLayout({ layout })
  if (source === DEFAULT_LAYOUT) return false
  const slots = readCardSlots(source)
  return slots === null || slots.contextTerm === fieldId
}

/**
 * Whether two versions of an action look alike, but for the parts only one of
 * them has: a card built anew for its parts has another layout and is the
 * same card.
 */
export function isSameLook(a: Look, b: Look): boolean {
  const inBoth = (id: string) =>
    [a, b].every(({ outputSchema }) => outputSchema.some((field) => field.id === id))
  const lookOf = ({ layout, outputSchema }: Look): string => {
    const source = resolveActionLayout({ layout })
    const slots = readCardSlots(source)
    if (slots) {
      return DICTIONARY_SLOTS.map((slot) => {
        const id = slots[slot]
        return id !== undefined && inBoth(id) ? id : ""
      }).join("|")
    }
    const marked = findMarkedCard({ layout, outputSchema })
    return marked === -1 ? source : `marked-${marked}`
  }
  return lookOf(a) === lookOf(b)
}
