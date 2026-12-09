import type { ModelMessage, UserModelMessage } from "ai"
import { clipToolResults, hasClippedToolResult, stripProviderState } from "./context"
import { estimateTokens } from "./tokens"

/**
 * A conversation has no length limit: before the turn that would pass
 * `COMPACT_AT` of what a model step may carry, the model writes a summary of
 * it, and from then on it is given the summary and the last turns in place of
 * everything before. The panel keeps showing every message.
 */

/** How full a conversation gets before it is compacted. */
export const COMPACT_AT = 0.7
/** How full it may be afterwards: room for the turns that follow. */
const COMPACT_TO = 0.5
/** How full a step may be sent: a fuller one is first cut to this, as far as cutting goes (`fitStep`). */
export const STEP_FITS_AT = 0.92

/** The turns kept as they were said, after the summary. */
const KEPT_TURNS = 2
/**
 * What a kept turn's tool result is cut to, in tokens as `estimateTokens`
 * counts them: a sixth of a `read_page` part, some 2,000 characters of English.
 */
const KEPT_TOOL_RESULT_TOKENS = 650
/** What an earlier tool result is cut to when one turn's reading fills the conversation. */
const IN_TURN_TOOL_RESULT_TOKENS = [650, 130] as const
/** How close to the longest cut that fits the search for it stops. */
const FIT_SEARCH_STEP_TOKENS = 65

const SUMMARY_MARK = "[Summary of the conversation so far]"
const TRIMMED_NOTE = `${SUMMARY_MARK}\nThe earliest messages of this conversation were removed to keep it within the model's limits. They are no longer available.`

/**
 * Asked at the end of the conversation as it stands, with the same system
 * prompt, tools and settings, so a provider's prompt cache serves everything
 * before it.
 */
export const SUMMARY_INSTRUCTION = `The conversation is getting long. Write a summary that will replace everything above, so that the conversation can go on with only the summary and the last two exchanges.

Write it in the language the user has been writing in, in these sections, leaving out a section that has nothing:
1. What the user wants: their goals, the language they are learning and their level if it showed, and how they like answers.
2. Pages and sources: each page read (title and URL) and the facts from it that the conversation used.
3. Words and notes: what was saved, changed or looked up in the user's notebooks, with notebook names and the ids that later steps may need.
4. Answers so far: the conclusions and explanations given, briefly.
5. Open threads: what the user is waiting for or said they would do next.

Do not call any tool. Reply with the summary only.`

function summaryMessage(text: string): UserModelMessage {
  return { role: "user", content: [{ type: "text", text }] }
}

function isSummaryMessage(message: ModelMessage | undefined): boolean {
  if (message?.role !== "user") return false
  const text =
    typeof message.content === "string"
      ? message.content
      : message.content[0]?.type === "text"
        ? message.content[0].text
        : ""
  return text.startsWith(SUMMARY_MARK)
}

/** Where each turn starts: the user's messages, the summary aside. */
function turnStarts(messages: readonly ModelMessage[]): number[] {
  const starts: number[] = []
  messages.forEach((message, index) => {
    if (message.role === "user" && !isSummaryMessage(message)) starts.push(index)
  })
  return starts
}

/**
 * The conversation as the turns that are over and the one that is open: the
 * last user message with whatever has answered it so far. Only the turns that
 * are over are summarized: a question still waiting for its answer has to
 * reach the model as it was asked.
 */
export function splitOpenTurn(context: readonly ModelMessage[]): {
  settled: ModelMessage[]
  open: ModelMessage[]
} {
  const start = turnStarts(context).at(-1)
  return start === undefined
    ? { settled: [...context], open: [] }
    : { settled: context.slice(0, start), open: context.slice(start) }
}

/** Whether there is a turn in the messages to summarize or drop. */
export function hasTurns(messages: readonly ModelMessage[]): boolean {
  return turnStarts(messages).length > 0
}

/**
 * Whether the messages hold each of a conversation's `turns` turns as it was
 * said: none summarized away or dropped, and no tool result cut short.
 */
export function holdsEveryTurn(messages: readonly ModelMessage[], turns: number): boolean {
  return turnStarts(messages).length >= turns && !hasClippedToolResult(messages)
}

/** The conversation with the request for a summary at its end. */
export function buildSummaryRequest(context: readonly ModelMessage[]): ModelMessage[] {
  return [...context, { role: "user", content: [{ type: "text", text: SUMMARY_INSTRUCTION }] }]
}

/**
 * The conversation as it goes on after a summary: the summary, then the last
 * turns with their reasoning removed and their tool results cut short. The
 * turns are rewritten, so nothing a provider tied to the old history may stay.
 */
export function compactWithSummary(
  context: readonly ModelMessage[],
  summary: string,
): ModelMessage[] {
  const starts = turnStarts(context)
  const keepFrom = starts.at(-KEPT_TURNS) ?? starts[0] ?? context.length
  const kept = clipToolResults(stripProviderState(context.slice(keepFrom)), KEPT_TOOL_RESULT_TOKENS)
  return [summaryMessage(`${SUMMARY_MARK}\n${summary.trim()}`), ...kept]
}

/**
 * The conversation without its oldest turns, as many as it takes for `fits`.
 * The last turn always stays. A summary from an earlier compaction stays too;
 * without one, a note says that messages are missing.
 */
export function dropOldestTurns(
  context: readonly ModelMessage[],
  fits: (messages: ModelMessage[]) => boolean,
): ModelMessage[] {
  const summary = isSummaryMessage(context[0]) ? context[0] : undefined
  const body = stripProviderState(summary ? context.slice(1) : context)
  const starts = turnStarts(body)
  if (starts.length < 2) return summary ? [summary, ...body] : body

  const head = summary ?? summaryMessage(TRIMMED_NOTE)
  for (const start of starts.slice(1, -1)) {
    const candidate = [head, ...body.slice(start)]
    if (fits(candidate)) return candidate
  }
  return [head, ...body.slice(starts.at(-1))]
}

export interface CompactionResult {
  context: ModelMessage[]
  kind: "summary" | "trimmed"
  summary?: string
  /**
   * Set when turns are in neither the summary nor the conversation that goes
   * on: the request for the summary could not carry them. The summary alone
   * then does not say what became of the earlier messages.
   */
  droppedTurns?: true
}

/**
 * Compacts a conversation. `summarize` asks the model; when it fails or writes
 * nothing, the oldest turns are dropped instead, so a conversation never
 * depends on one more model call succeeding to go on.
 */
export async function compactContext(
  context: readonly ModelMessage[],
  options: {
    summarize: (request: ModelMessage[]) => Promise<string>
    /** How full the messages are, as a fraction of what a step may carry. */
    used: (messages: ModelMessage[]) => number
    /**
     * The turn that is open, when `context` is the turns before it. The steps
     * that follow carry it too, so it counts toward what the compacted
     * conversation may take. The request for the summary does not hold it.
     */
    open?: readonly ModelMessage[]
  },
): Promise<CompactionResult> {
  const open = options.open ?? []
  const fits = (messages: ModelMessage[]) => options.used([...messages, ...open]) <= COMPACT_TO
  const turns = turnStarts(context).length
  /** How many of the turns, the last ones, the summary was asked of. */
  let summarized = turns
  let summary = ""
  try {
    // The request holds the whole conversation plus the instruction: one that
    // is already over the limit has its older tool results cut first, and
    // then its oldest turns dropped, of which the summary says nothing.
    let request = buildSummaryRequest(context)
    if (options.used(request) > STEP_FITS_AT) {
      const fitted = fitStep(context, options.used)
      summarized = turnStarts(fitted).length
      request = buildSummaryRequest(fitted)
    }
    summary = (await options.summarize(request)).trim()
  } catch {
    // No summary: the oldest turns are dropped below.
  }

  if (!summary) {
    const clipped = clipToolResults(stripProviderState(context), KEPT_TOOL_RESULT_TOKENS)
    return { context: fits(clipped) ? clipped : dropOldestTurns(clipped, fits), kind: "trimmed" }
  }
  const compacted = compactWithSummary(context, summary)
  const kept = fits(compacted) ? compacted : dropOldestTurns(compacted, fits)
  return {
    context: kept,
    kind: "summary",
    summary,
    // A turn left out of the request is not lost while it is one of those kept as they were said.
    ...(Math.max(summarized, turnStarts(kept).length) < turns && { droppedTurns: true }),
  }
}

function longestToolResult(messages: readonly ModelMessage[]): number {
  let longest = 0
  for (const message of messages) {
    if (message.role !== "tool") continue
    for (const part of message.content) {
      if (part.type === "tool-result") {
        longest = Math.max(longest, estimateTokens(JSON.stringify(part.output) ?? ""))
      }
    }
  }
  return longest
}

/**
 * The messages with every tool result cut to the longest length that fits, so
 * the results of one step that are too much together each keep an equal share
 * of the room. Never shorter than the shortest in-turn cut: below that a
 * result says nothing.
 */
function clipResultsToFit(
  messages: readonly ModelMessage[],
  fits: (messages: ModelMessage[]) => boolean,
): ModelMessage[] {
  let shortest: number = IN_TURN_TOOL_RESULT_TOKENS.at(-1)!
  let fitted = clipToolResults(messages, shortest)
  if (!fits(fitted)) return fitted

  let tooLong = longestToolResult(messages)
  while (tooLong - shortest > FIT_SEARCH_STEP_TOKENS) {
    const middle = Math.floor((shortest + tooLong) / 2)
    const candidate = clipToolResults(messages, middle)
    if (fits(candidate)) {
      shortest = middle
      fitted = candidate
    } else {
      tooLong = middle
    }
  }
  return fitted
}

/**
 * The messages of a step that is about to be sent, made to fit when one turn's
 * tool results have filled the conversation: the earlier results are cut, then
 * the oldest turns dropped, and as a last resort the newest results cut too,
 * as little as it takes. Returns the same array when it already fits.
 */
export function fitStep(
  messages: readonly ModelMessage[],
  used: (messages: ModelMessage[]) => number,
): ModelMessage[] {
  const fits = (candidate: ModelMessage[]) => used(candidate) <= STEP_FITS_AT
  if (fits(messages as ModelMessage[])) return messages as ModelMessage[]

  let fitted = stripProviderState(messages)
  for (const maxTokens of IN_TURN_TOOL_RESULT_TOKENS) {
    fitted = clipToolResults(fitted, maxTokens, { keepLastToolMessage: true })
    if (fits(fitted)) return fitted
  }
  fitted = dropOldestTurns(fitted, fits)
  if (fits(fitted)) return fitted
  return clipResultsToFit(fitted, fits)
}
