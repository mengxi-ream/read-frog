import type { SubtitlesFragment } from "../types"
import type { PromptableProviderRef } from "@/utils/providers/provider-ref"
import { sendMessage } from "@/utils/message"
import { normalizeForAlignment } from "./alignment"
import { limitCueLength } from "./cue-length"
import { cutWordsLikeCues, splitCuesIntoWords } from "./recut"
import { endChunkAtSentence } from "./segmentation-chunk"

const NEWLINE_PATTERN = /\n/g
const WHITESPACE_PATTERN = /\s+/g
const VTT_TIMESTAMP_PATTERN = /^(\d+)\s*-->\s*(\d+)$/

/**
 * Hosted `prompt` is capped at 32000 characters by the contract. Held below it
 * so the prompt template and instructions have room, and so a split happens
 * before the server would reject the request outright.
 */
const HOSTED_SEGMENTATION_MAX_PROMPT_CHARS = 28000

export function cleanFragmentsForAi(fragments: SubtitlesFragment[]): SubtitlesFragment[] {
  return fragments
    .map((fragment) => ({
      ...fragment,
      text: fragment.text.replace(NEWLINE_PATTERN, " ").replace(WHITESPACE_PATTERN, " ").trim(),
    }))
    .filter((fragment) => fragment.text.length > 0)
}

export function formatFragmentsToJson(fragments: SubtitlesFragment[]): string {
  return JSON.stringify(
    fragments.map((f) => ({
      s: f.start,
      e: f.end,
      t: f.text,
    })),
  )
}

/**
 * Parse simplified VTT content returned from AI to fragments
 * Format:
 * WEBVTT
 *
 * 1000 --> 1500
 * Hello world.
 *
 * 2000 --> 3500
 * This is a sentence.
 */
export function parseSimplifiedVttToFragments(vtt: string): SubtitlesFragment[] {
  const fragments: SubtitlesFragment[] = []
  const lines = vtt.trim().split("\n")

  let lineIndex = 0
  // Skip WEBVTT header
  while (lineIndex < lines.length && !lines[lineIndex]!.includes("-->")) {
    lineIndex++
  }

  while (lineIndex < lines.length) {
    const line = lines[lineIndex]!.trim()

    // Match timestamp line: "1000 --> 1500" (milliseconds format)
    const match = line.match(VTT_TIMESTAMP_PATTERN)
    if (match) {
      const start = Number.parseInt(match[1]!, 10)
      const end = Number.parseInt(match[2]!, 10)

      // Collect text lines
      const textLines: string[] = []
      lineIndex++
      while (
        lineIndex < lines.length &&
        lines[lineIndex]!.trim() !== "" &&
        !lines[lineIndex]!.includes("-->")
      ) {
        textLines.push(lines[lineIndex]!.trim())
        lineIndex++
      }

      if (textLines.length > 0) {
        fragments.push({
          text: textLines.join("\n"),
          start,
          end,
        })
      }
    } else {
      lineIndex++
    }
  }

  return fragments
}

/**
 * Takes each cue's times from the fragments its text came from. Models copy the words
 * reliably but not the times: a cue after a silence often starts at the previous cue's
 * end, showing its translation before anyone speaks. Null when the cues do not spell
 * out the fragments in order (the model reworded, dropped or added words).
 */
export function retimeCuesFromFragments(
  cues: SubtitlesFragment[],
  fragments: SubtitlesFragment[],
): SubtitlesFragment[] | null {
  const fragmentTexts = fragments.map((fragment) => normalizeForAlignment(fragment.text))
  let fragmentIndex = 0
  let offset = 0
  const retimed: SubtitlesFragment[] = []

  const skipConsumedFragments = () => {
    while (fragmentIndex < fragmentTexts.length && offset >= fragmentTexts[fragmentIndex]!.length) {
      fragmentIndex++
      offset = 0
    }
  }

  for (const cue of cues) {
    let remaining = normalizeForAlignment(cue.text)
    if (!remaining) return null
    let first = -1
    let last = -1

    while (remaining) {
      skipConsumedFragments()
      if (fragmentIndex >= fragmentTexts.length) return null
      const rest = fragmentTexts[fragmentIndex]!.slice(offset)
      const length = Math.min(rest.length, remaining.length)
      if (rest.slice(0, length) !== remaining.slice(0, length)) return null
      if (first < 0) first = fragmentIndex
      last = fragmentIndex
      offset += length
      remaining = remaining.slice(length)
    }

    retimed.push({ ...cue, start: fragments[first]!.start, end: fragments[last]!.end })
  }

  skipConsumedFragments()
  if (fragmentIndex < fragmentTexts.length) return null

  // Two cues that split one fragment both claim it; the earlier one ends where the later starts.
  for (let i = 0; i < retimed.length - 1; i++) {
    const cue = retimed[i]!
    const next = retimed[i + 1]!
    if (cue.end > next.start) cue.end = next.start
    if (cue.end <= cue.start) return null
  }

  return retimed
}

export interface AiSegmentationOptions {
  /**
   * The fragments are cues to recut (`SubtitlesFetcher.isRecutByAi`). The model is given their
   * words, as their cuts are what it has to undo, and only its cuts are taken from its answer
   * (`cutWordsLikeCues`).
   */
  recut?: boolean
}

/**
 * Perform AI segmentation on a block of subtitle fragments.
 *
 * `providerRef` is resolved once per session/run by the caller: segmentation
 * runs per look-ahead block, and a hosted ref costs a hostedAi.status round
 * trip to resolve, so resolving here would pay that per block. Both subtitle
 * routes gate on the same hosted feature, so the session's `videoSubtitles`
 * ref serves segmentation as-is; the wider-budget segmentation route is picked
 * in the background by the message handler.
 */
export async function aiSegmentBlock(
  fragments: SubtitlesFragment[],
  providerRef: PromptableProviderRef,
  { recut = false }: AiSegmentationOptions = {},
): Promise<SubtitlesFragment[]> {
  const cleanedFragments = cleanFragmentsForAi(fragments)
  if (cleanedFragments.length === 0) {
    return fragments
  }

  return segmentFragments(
    recut ? splitCuesIntoWords(cleanedFragments) : cleanedFragments,
    providerRef,
    recut,
  )
}

async function segmentFragments(
  fragments: SubtitlesFragment[],
  providerRef: PromptableProviderRef,
  recut: boolean,
): Promise<SubtitlesFragment[]> {
  const jsonContent = formatFragmentsToJson(cleanFragmentsForAi(fragments))

  // A hosted prompt is capped server-side, and the live path stays far under it
  // (one look-ahead window), but the download path segments a whole file. Split
  // rather than truncate: dropping the tail of subtitle JSON silently loses
  // cues, which is a correctness bug, not a degraded result. Local providers
  // have no such cap, so they never split.
  if (providerRef.kind === "system" && jsonContent.length > HOSTED_SEGMENTATION_MAX_PROMPT_CHARS) {
    if (fragments.length < 2) {
      throw new Error("A single subtitle fragment exceeds the hosted segmentation limit")
    }
    const half = Math.floor(fragments.length / 2)
    const firstHalf = endChunkAtSentence(fragments.slice(0, half), fragments[half]!)
    const [head, tail] = await Promise.all([
      segmentFragments(firstHalf, providerRef, recut),
      segmentFragments(fragments.slice(firstHalf.length), providerRef, recut),
    ])
    return [...head, ...tail]
  }

  const segmentedVtt = await sendMessage("aiSegmentSubtitles", {
    jsonContent,
    providerRef,
    recut,
  })

  const segmentedFragments = parseSimplifiedVttToFragments(segmentedVtt)

  if (segmentedFragments.length === 0) {
    throw new Error("AI segmentation returned empty result")
  }

  if (recut) {
    const recutCues = cutWordsLikeCues(fragments, segmentedFragments)
    if (!recutCues) {
      throw new Error("AI segmentation returned other words than it was given")
    }
    return recutCues
  }

  const cues = limitCueLength(segmentedFragments, fragments)
  return (
    retimeCuesFromFragments(cues, fragments) ??
    // A cut between two fragments that start together leaves a cue no time. The model's own cues
    // can still be timed then, and a cue too long reads better than a chunk shown early.
    retimeCuesFromFragments(segmentedFragments, fragments) ??
    cues
  )
}
