import type { RecordedTranscript } from "./types"

/**
 * The same 24 s of the same broadcast as `LIVE_NEWS_TRUETEXT_REPLAY`, from the
 * same recognizer run WITHOUT TrueText: no punctuation, lower case, stutters kept
 * ("you know to to sort of have have"). Partials up to the ~24.8 s cut (ending at
 * "...how Ukraine"), no final. The no-punctuation control: here a sentence never
 * closes on its own, so the only commits are the forced character-cut ones.
 */
export const LIVE_NEWS_NOPUNCT_REPLAY: RecordedTranscript[] = [
  { atMs: 5928, kind: "partial", text: "you know" },
  { atMs: 6630, kind: "partial", text: "you know to to" },
  { atMs: 6930, kind: "partial", text: "you know to to sort of have" },
  { atMs: 7331, kind: "partial", text: "you know to to sort of have have" },
  { atMs: 7630, kind: "partial", text: "you know to to sort of have have his" },
  { atMs: 7931, kind: "partial", text: "you know to to sort of have have his enemies" },
  { atMs: 8731, kind: "partial", text: "you know to to sort of have have his enemies conven" },
  {
    atMs: 9030,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently",
  },
  {
    atMs: 10136,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conven",
  },
  {
    atMs: 10432,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently",
  },
  {
    atMs: 11033,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die",
  },
  {
    atMs: 11435,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after",
  },
  {
    atMs: 13636,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days",
  },
  {
    atMs: 13938,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after",
  },
  {
    atMs: 14435,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a",
  },
  {
    atMs: 14536,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation",
  },
  {
    atMs: 16336,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and",
  },
  {
    atMs: 18336,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i",
  },
  {
    atMs: 18440,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i",
  },
  {
    atMs: 18841,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't",
  },
  {
    atMs: 19442,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously",
  },
  {
    atMs: 19842,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm",
  },
  {
    atMs: 20145,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not",
  },
  {
    atMs: 20541,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune",
  },
  {
    atMs: 20847,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune tell",
  },
  {
    atMs: 20940,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller",
  },
  {
    atMs: 21553,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspond",
  },
  {
    atMs: 21847,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i",
  },
  {
    atMs: 22346,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see",
  },
  {
    atMs: 22952,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be",
  },
  {
    atMs: 23251,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to",
  },
  {
    atMs: 23352,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say",
  },
  {
    atMs: 23660,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how",
  },
  {
    atMs: 24354,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how you",
  },
  {
    atMs: 24756,
    kind: "partial",
    text: "you know to to sort of have have his enemies conveniently conveniently die days after days after a confrontation and i i i don't obviously i'm i'm not fortune teller correspondent i'd love to see i'd love to be able to say how how ukraine",
  },
]
