import type { RecordedTranscript } from "./types"

/**
 * A real recognizer stream recorded off the same live news broadcast as
 * `live-news-sample.fixture.ts`, but with Azure's TrueText post-processing on:
 * partials carry sentence punctuation, capitalization and de-stuttering, so
 * earlier text is rewritten as the stream goes (a period appears, "to to" becomes
 * "to", a period at "see." is pulled back to a comma). The audio was fed for 24 s
 * only and the stream then cut, so this keeps the partials up to the ~24.8 s mark
 * (ending at "...how Ukraine") and has NO final — metrics count only what the cut
 * left settled. Content-aligned with `LIVE_NEWS_NOPUNCT_REPLAY` for a punctuation
 * vs no-punctuation comparison. No Azure translation is bundled.
 */
export const LIVE_NEWS_TRUETEXT_REPLAY: RecordedTranscript[] = [
  { atMs: 6659, kind: "partial", text: "To" },
  { atMs: 6948, kind: "partial", text: "To sort of have" },
  { atMs: 7656, kind: "partial", text: "To sort of have his" },
  { atMs: 7953, kind: "partial", text: "To sort have his enemies" },
  { atMs: 8757, kind: "partial", text: "To sort of have his enemies conven" },
  { atMs: 9057, kind: "partial", text: "To sort of have his enemies conveniently" },
  { atMs: 10154, kind: "partial", text: "To sort of have his enemies conveniently conven" },
  { atMs: 10453, kind: "partial", text: "To sort of have his enemies conveniently conveniently" },
  {
    atMs: 11155,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die",
  },
  {
    atMs: 11455,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after",
  },
  {
    atMs: 13661,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days",
  },
  {
    atMs: 13961,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after",
  },
  {
    atMs: 14262,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a",
  },
  {
    atMs: 14569,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation",
  },
  {
    atMs: 16369,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation and",
  },
  {
    atMs: 18367,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation and I",
  },
  {
    atMs: 18876,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation and I don't",
  },
  {
    atMs: 19469,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation. And I don't, obviously",
  },
  {
    atMs: 19870,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation. And I don't obviously I'm",
  },
  {
    atMs: 20182,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation. And I don't, obviously I'm not",
  },
  {
    atMs: 20574,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation. And I don't, obviously I'm not fortune",
  },
  {
    atMs: 20973,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation. And I don't, obviously I'm not fortune teller",
  },
  {
    atMs: 21585,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation. And I don't obviously I'm not fortune teller correspond",
  },
  {
    atMs: 21879,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation. And I don't obviously I'm not fortune teller correspondent I",
  },
  {
    atMs: 22380,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation. And I don't, obviously I'm not fortune teller correspondent. I'd love to see",
  },
  {
    atMs: 22986,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation. And I don't, obviously I'm not fortune teller correspondent. I'd love to see. I'd love to be",
  },
  {
    atMs: 23288,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation. And I don't obviously I'm not fortune teller correspondent. I'd love to see, I'd love to be able",
  },
  {
    atMs: 23389,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation. And I don't obviously I'm not fortune teller correspondent. I'd love to see, I'd love to be able to say",
  },
  {
    atMs: 23693,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation. And I don't, obviously I'm not fortune teller correspondent. I'd love to see, I'd love to be able to say how",
  },
  {
    atMs: 24390,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation. And I don't obviously I'm not fortune teller correspondent. I'd love to see I'd love to be able to say how you",
  },
  {
    atMs: 24791,
    kind: "partial",
    text: "To sort of have his enemies conveniently, conveniently die days after days after a confrontation. And I don't obviously I'm not fortune teller correspondent. I'd love to see, I'd love to be able to say how Ukraine",
  },
]
