import type { ModelMessage } from "ai"
import type { ChatCompactionData, ChatUIMessage } from "./types"

/**
 * A conversation is never shortened where it is kept. When a turn would send
 * more than `COMPACT_AT` of what a model step may carry, a record is written
 * into its answer, and from there on the model is given less than was said
 * (`projectContext`): first without what the provider attached to its earlier
 * answers, then without the earlier tool results that are large, and only
 * then with a summary the model writes, each tried only when the one before
 * does not bring the conversation to `COMPACT_TO`. A summary stands for what
 * came before the question being answered and no more, so one is asked for
 * only where that is much (`SUMMARY_FREES_AT_LEAST`). A conversation that
 * cannot be brought under what a step carries ends its turn, and the user
 * starts a new one.
 */

/** How full a conversation gets before a turn makes room in it. */
export const COMPACT_AT = 0.7
/** How full it may be afterwards: room for the turns that follow. */
export const COMPACT_TO = 0.5
/** How full a step is sent without leaving out the large tool results before it. */
export const STEP_FITS_AT = 0.92
/**
 * What a summary has to be able to give back to be asked for, were it to take
 * no room itself: as much as making room is for. It is counted over what
 * leaving the earlier large tool results out gives, which costs nothing and
 * which a summary's record does as well. A summary is a model call that is
 * paid for, written of the whole conversation, the turn being answered
 * included: after a turn that read five parts of a page and failed, Try again
 * had one written that took a tenth of a Free account's step, where the
 * question was the conversation's first and there was nothing for it to stand for.
 */
export const SUMMARY_FREES_AT_LEAST = COMPACT_AT - COMPACT_TO

/** The turns given as they were said, after the summary. */
const KEPT_TURNS = 2

/**
 * Asked at the end of the conversation as it stands, with the same system
 * prompt, tools and settings, so a provider's prompt cache serves everything
 * before it.
 */
export const SUMMARY_INSTRUCTION = `The conversation is getting long. Write a summary that will replace everything above, so that the conversation can go on with only the summary and the last two exchanges.

Write it in the language the user has been writing in, in these sections, leaving out a section that has nothing:
1. What the user wants: their goals, the language they are learning and their level if it showed, and how they like answers.
2. Pages and sources: each page read (title and URL) and the facts from it that the conversation used.
3. Images: each image the user attached and what the conversation used from it, such as the text in a screenshot or what a picture shows. The images themselves will no longer be given.
4. Words and notes: what was saved, changed or looked up in the user's notebooks, with notebook names and the ids that later steps may need.
5. Answers so far: the conclusions and explanations given, briefly.
6. Open threads: what the user is waiting for or said they would do next.

Do not call any tool. Reply with the summary only.`

/** The conversation with the request for a summary at its end. */
export function buildSummaryRequest(context: readonly ModelMessage[]): ModelMessage[] {
  return [...context, { role: "user", content: [{ type: "text", text: SUMMARY_INSTRUCTION }] }]
}

/**
 * The conversation as it would be with the record at the end of its last
 * message, the answer being written: for measuring what a record would leave
 * before it is written.
 */
export function withRecord(
  log: readonly ChatUIMessage[],
  data: ChatCompactionData,
): ChatUIMessage[] {
  const answer = log.at(-1)
  if (!answer) return []
  return [
    ...log.slice(0, -1),
    { ...answer, parts: [...answer.parts, { type: "data-compaction", data }] },
  ]
}

/**
 * The messages a summary may keep from, the one that keeps most first: each
 * of the last turns before the one being answered, then that turn itself.
 * The question being answered is always given as it was asked.
 */
export function keptFromCandidates(log: readonly ChatUIMessage[]): string[] {
  const questions = log.filter((message) => message.role === "user").map((message) => message.id)
  return questions.slice(-(KEPT_TURNS + 1))
}
