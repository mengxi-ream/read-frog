import type { ChatToolOutput } from "./types"
import { formatTimestamp } from "@/utils/subtitles/transcript"
import { truncateText } from "@/utils/truncate-text"
import { PAGE_PART_MAX_TOKENS } from "./read-page"
import { estimateTokens } from "./tokens"

/** The most of a transcript that is split into parts at all: as much as 35 full parts hold, as a page. */
const TRANSCRIPT_MAX_TOKENS = 35 * PAGE_PART_MAX_TOKENS

const FIND_MAX_PASSAGES = 20
/** The lines shown before and after a line that matches, so a match reads in its sentence. */
const FIND_CONTEXT_LINES = 1
const OUTLINE_START_MAX_CHARS = 60

/** One caption of a video, its times in milliseconds from the video's start. */
export interface TranscriptLine {
  start: number
  end: number
  text: string
}

/** Where the player was in the video when its captions were read. */
export interface VideoPosition {
  /** Milliseconds from the video's start, on the clock its captions' times are. */
  at: number
  playing: boolean
}

/** What is said in a video, as the reader in its frame found it. */
export interface VideoTranscript {
  title: string
  url: string
  /** The video's own captions, or the AI subtitles the user had Read Frog make. */
  source: "captions" | "ai"
  /** As the site or the transcription names it, often a BCP 47 code; "" when it does not say. */
  language: string
  lines: TranscriptLine[]
  /** Null where the reader found no player to ask. */
  position: VideoPosition | null
}

/** The video a frame plays, as its reader names it. */
export interface VideoInfo {
  title: string
  url: string
}

/**
 * Where a video without captions stands with AI subtitles, when there are none
 * to read: being made now, made and empty, to be had with Read Frog's button
 * in the player, or only once that button is there, or not to be had.
 */
export type AiSubtitlesState =
  | "making"
  | "no-speech"
  | "in-player"
  | "no-player-button"
  | "unavailable"

/**
 * What the transcript reader found in the frame it was run in
 * (`chat-video-reader`). It never says why it could not read in a way that
 * depends on the site: every site's player is read the same way.
 */
export type VideoRead =
  | { status: "no-video" }
  | { status: "no-captions"; video: VideoInfo; aiSubtitles: AiSubtitlesState }
  // The captions can't be read for now, as while an ad plays in the video's place or until the
  // user signs in to the site: `message` says what the user can do about it.
  | { status: "not-ready"; video: VideoInfo; message: string }
  | { status: "failed"; video: VideoInfo; message: string }
  | { status: "read"; transcript: VideoTranscript }

/**
 * A `read_transcript` call's arguments as the model wrote them. The tool asks
 * for a number and strings, and nothing holds a model to that.
 */
export interface ReadTranscriptRequest {
  part?: unknown
  find?: unknown
  from?: unknown
  to?: unknown
}

interface TranscriptPart {
  lines: RenderedLine[]
  /** The rendered lines, one to a line of text. */
  text: string
}

interface RenderedLine extends TranscriptLine {
  /** The line as the model reads it: its start time, then what is said. */
  rendered: string
}

const TIME = /^(?:(\d+):)?(\d+):(\d{1,2}(?:\.\d+)?)$/
const SECONDS = /^\d+(?:\.\d+)?$/

/**
 * A time in a video, in milliseconds, from what a model wrote for one: "1:30",
 * "1:02:30", or a number of seconds, as a number or a string. Null for
 * anything else.
 */
export function parseVideoTime(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? Math.round(value * 1000) : null
  }
  if (typeof value !== "string") return null
  const text = value.trim()
  if (SECONDS.test(text)) return Math.round(Number(text) * 1000)
  const match = TIME.exec(text)
  if (!match) return null
  const [, hours, minutes, seconds] = match
  return Math.round(((Number(hours ?? 0) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000)
}

function renderLine(line: TranscriptLine): RenderedLine {
  // A caption's own line breaks only fit it to the player.
  const text = line.text.replace(/\s+/g, " ").trim()
  return { ...line, text, rendered: `[${formatTimestamp(line.start)}] ${text}` }
}

/**
 * The lines with something said in them, in the order they are said, as the
 * model reads them; past `TRANSCRIPT_MAX_TOKENS`, the time the rest begins at.
 */
function renderLines(lines: readonly TranscriptLine[]): {
  lines: RenderedLine[]
  cutAt: number | null
} {
  const rendered: RenderedLine[] = []
  let tokens = 0
  for (const line of [...lines].sort((a, b) => a.start - b.start).map(renderLine)) {
    if (!line.text) continue
    tokens += estimateTokens(line.rendered) + 1
    if (tokens > TRANSCRIPT_MAX_TOKENS) return { lines: rendered, cutAt: line.start }
    rendered.push(line)
  }
  return { lines: rendered, cutAt: null }
}

function packIntoParts(lines: readonly RenderedLine[], maxTokens: number): TranscriptPart[] {
  const parts: TranscriptPart[] = []
  let current: TranscriptPart | null = null
  let currentTokens = 0
  for (const line of lines) {
    // One token for the line break before it.
    const tokens = estimateTokens(line.rendered) + 1
    if (current && currentTokens + tokens <= maxTokens) {
      current.lines.push(line)
      current.text += `\n${line.rendered}`
      currentTokens += tokens
    } else {
      current = { lines: [line], text: line.rendered }
      currentTokens = tokens
      parts.push(current)
    }
  }
  return parts
}

/**
 * A transcript's lines as parts of at most `maxTokens`: whole lines, as many
 * as fit, in order. A part ends on a line, never inside one.
 */
export function splitTranscriptIntoParts(
  lines: readonly TranscriptLine[],
  maxTokens = PAGE_PART_MAX_TOKENS,
): TranscriptPart[] {
  return packIntoParts(renderLines(lines).lines, maxTokens)
}

/** A transcript as a call reads it. */
interface ReadableTranscript {
  transcript: VideoTranscript
  parts: TranscriptPart[]
  /** Where the transcript stops for being too long to read, or null. */
  cutAt: number | null
}

function span(lines: readonly TranscriptLine[]): string {
  return `${formatTimestamp(lines[0]!.start)}–${formatTimestamp(lines.at(-1)!.end)}`
}

function partLabel(part: TranscriptPart): string {
  const first = part.lines[0]!.text
  const start = truncateText(first, OUTLINE_START_MAX_CHARS)
  return `${span(part.lines)}, from "${start}${start.length < first.length ? "…" : ""}"`
}

/**
 * A reading, not the time now: the result stays in the conversation, and the
 * user watches on, so a later question about where they are reads again.
 */
function describePosition({ at, playing }: VideoPosition): string {
  return `As of this call, the user is at ${formatTimestamp(at)} in the video, which is ${playing ? "playing" : "paused"}.`
}

function describeSource({ source, language }: VideoTranscript): string {
  const named = language ? `, in ${JSON.stringify(language)}` : ""
  if (source === "ai") {
    return `AI subtitles the user had Read Frog make from the video's sound${named}`
  }
  return `the video's own${named || ", in a language they do not name"}`
}

function header({ transcript, cutAt }: ReadableTranscript): string {
  return [
    `Video: ${transcript.title}`,
    `URL: ${transcript.url}`,
    `Captions: ${describeSource(transcript)}`,
    ...(transcript.position ? [describePosition(transcript.position)] : []),
    ...(cutAt === null
      ? []
      : [
          `The transcript stops at ${formatTimestamp(cutAt)}: what is said after that is more than can be read.`,
        ]),
  ].join("\n")
}

function wrapContent(text: string): string {
  // A caption that closed the block itself would pass what follows it as something other than the transcript.
  const content = text.replace(/<\s*\/\s*transcript\s*>/gi, "<\\/transcript>")
  return `<transcript>\n${content}\n</transcript>`
}

function renderOutline(parts: readonly TranscriptPart[], shown: number): string {
  return parts
    .map(
      (part, index) =>
        `${index + 1}. ${partLabel(part)} (${part.text.length} characters)${index === shown ? " <- below" : ""}`,
    )
    .join("\n")
}

function renderPart(read: ReadableTranscript, index: number): string {
  const { parts } = read
  const all = parts.flatMap((part) => part.lines)
  if (parts.length === 1) {
    return `${header(read)}\nThe whole transcript, ${span(all)}.\n\n${wrapContent(parts[0]!.text)}`
  }
  const total = parts.reduce((sum, part) => sum + part.text.length, 0)
  return [
    header(read),
    `The transcript runs ${span(all)}: ${total} characters, in ${parts.length} parts. Part ${index + 1} is below. Read another with { "part": n }, a stretch of the video with { "from": "1:00", "to": "1:30" }, or search every part with { "find": "words" }. Earlier parts may be dropped from the conversation when it runs long, so note what matters as you read.`,
    `Parts:\n${renderOutline(parts, index)}`,
    wrapContent(parts[index]!.text),
  ].join("\n\n")
}

interface VideoRange {
  from: number
  /** Null to read on from `from`. */
  to: number | null
}

function isWithin(line: TranscriptLine, { from, to }: VideoRange): boolean {
  return line.end > from && (to === null || line.start < to)
}

function describeRange({ from, to }: VideoRange): string {
  return to === null
    ? `from ${formatTimestamp(from)}`
    : `between ${formatTimestamp(from)} and ${formatTimestamp(to)}`
}

function renderRange(read: ReadableTranscript, range: VideoRange): string {
  const lines = read.parts.flatMap((part) => part.lines)
  const within = lines.filter((line) => isWithin(line, range))
  if (within.length === 0) {
    return `${header(read)}\n\nNothing is said ${describeRange(range)}. The transcript runs ${span(lines)}.`
  }

  const shown: RenderedLine[] = []
  let tokens = 0
  for (const line of within) {
    const lineTokens = estimateTokens(line.rendered) + 1
    if (tokens + lineTokens > PAGE_PART_MAX_TOKENS && shown.length > 0) break
    shown.push(line)
    tokens += lineTokens
  }
  const rest = within.length - shown.length
  const next = rest > 0 ? formatTimestamp(within[shown.length]!.start) : ""
  const more =
    rest > 0
      ? ` That is as much as one call returns: ${rest} more ${rest === 1 ? "line follows" : "lines follow"}. Read on with { "from": "${next}"${range.to === null ? "" : `, "to": "${formatTimestamp(range.to)}"`} }.`
      : ""
  return `${header(read)}\nThe lines said ${describeRange(range)}, ${span(shown)}.${more}\n\n${wrapContent(shown.map((line) => line.rendered).join("\n"))}`
}

/**
 * Lower case to match by, a character for each character of the text, so that
 * where a match is in the folded text is where it is in the text. `toLowerCase`
 * alone makes two of "İ", an "i" and a dot above.
 */
function foldCase(text: string): string {
  return text.replace(/\u0130/g, "i").toLowerCase()
}

interface Match {
  /** The index of the line the match starts in. */
  index: number
  /** How many of the words were found; all of them for the words as written. */
  words: number
  exact: boolean
}

function findMatches(lines: readonly RenderedLine[], query: string): Match[] {
  const needle = foldCase(query)
  const words = [...new Set(needle.split(/\s+/).filter(Boolean))]
  // A model searches with a handful of keywords as often as with a phrase, so
  // a line counts with half of the words or more, not only with all of them.
  const enoughWords = Math.ceil(words.length / 2)
  const matches: Match[] = []
  // The line the words as written ran on into, which is not a match of its own.
  let continued = -1
  lines.forEach((line, index) => {
    const text = foldCase(line.text)
    // Captions break a sentence over lines, so the words as written are looked
    // for across this line and the next, and counted where they start.
    const across = `${text} ${foldCase(lines[index + 1]?.text ?? "")}`
    const at = across.indexOf(needle)
    if (at !== -1 && at < text.length) {
      matches.push({ index, words: words.length, exact: true })
      if (at + needle.length > text.length) continued = index + 1
      return
    }
    const present = words.filter((word) => text.includes(word)).length
    if (index !== continued && words.length > 1 && present >= enoughWords) {
      matches.push({ index, words: present, exact: false })
    }
  })
  // The words as written come first, then the lines with the most of them, each in the order said.
  return matches.sort(
    (a, b) => Number(b.exact) - Number(a.exact) || b.words - a.words || a.index - b.index,
  )
}

function renderFind(read: ReadableTranscript, query: string, range: VideoRange | null): string {
  const numbered = read.parts
    .flatMap((part, index) => part.lines.map((line) => ({ line, part: index + 1 })))
    .filter(({ line }) => !range || isWithin(line, range))
  const lines = numbered.map(({ line }) => line)
  const where = range ? ` ${describeRange(range)}` : ""
  const matches = findMatches(lines, query)
  if (matches.length === 0) {
    return `${header(read)}\n\nNothing said${where} matches "${query}". Captions, above all the ones a site makes by itself, often spell names and rare words their own way: try fewer or other words, or read the parts: there are ${read.parts.length}.`
  }

  // Each match is shown with the lines around it; matches whose lines touch are one passage.
  let chosen = 0
  const taken = new Set<number>()
  let tokens = 0
  for (const match of matches) {
    if (chosen === FIND_MAX_PASSAGES) break
    const first = Math.max(0, match.index - FIND_CONTEXT_LINES)
    const last = Math.min(lines.length - 1, match.index + FIND_CONTEXT_LINES)
    let added = 0
    for (let index = first; index <= last; index++) {
      if (!taken.has(index)) added += estimateTokens(lines[index]!.rendered) + 1
    }
    if (tokens + added > PAGE_PART_MAX_TOKENS && chosen > 0) break
    chosen++
    for (let index = first; index <= last; index++) taken.add(index)
    tokens += added
  }

  const passages: string[] = []
  let passage: number[] = []
  const close = () => {
    if (passage.length === 0) return
    const { part } = numbered[passage[0]!]!
    passages.push([`[Part ${part}]`, ...passage.map((index) => lines[index]!.rendered)].join("\n"))
    passage = []
  }
  for (const index of [...taken].sort((a, b) => a - b)) {
    if (passage.length > 0 && index !== passage.at(-1)! + 1) close()
    passage.push(index)
  }
  close()

  const count =
    chosen < matches.length
      ? `${matches.length} lines said${where} match "${query}"; the best ${chosen} are below, each with the lines around it.`
      : `${matches.length} ${matches.length === 1 ? "line" : "lines"} said${where} ${matches.length === 1 ? "matches" : "match"} "${query}", below with the lines around ${matches.length === 1 ? "it" : "them"}.`
  return `${header(read)}\n${count}\n\n${wrapContent(passages.join("\n\n"))}`
}

/**
 * The stretch of the video a call asks for, or null for none. Only `to` reads
 * from the start; a time that is no time is told apart by `error`.
 */
function requestedRange(request: ReadTranscriptRequest): VideoRange | { error: string } | null {
  const given = (value: unknown) => value !== undefined && value !== null && value !== ""
  if (!given(request.from) && !given(request.to)) return null
  const from = given(request.from) ? parseVideoTime(request.from) : 0
  const to = given(request.to) ? parseVideoTime(request.to) : null
  if (from === null || (given(request.to) && to === null)) {
    const bad = from === null ? request.from : request.to
    return {
      error: `${JSON.stringify(bad)} is not a time in the video. Write a time as "1:30" or "1:02:30".`,
    }
  }
  if (to !== null && to <= from) {
    return {
      error: `"to" (${formatTimestamp(to)}) has to come after "from" (${formatTimestamp(from)}).`,
    }
  }
  return { from, to }
}

/** What `read_transcript` answers for a video whose captions were read. */
export function renderTranscriptRead(
  transcript: VideoTranscript,
  request: ReadTranscriptRequest,
): ChatToolOutput {
  const { lines, cutAt } = renderLines(transcript.lines)
  const read: ReadableTranscript = {
    transcript,
    parts: packIntoParts(lines, PAGE_PART_MAX_TOKENS),
    cutAt,
  }
  if (read.parts.length === 0) {
    return {
      text: `${header(read)}\n\nThe video's captions have no text in them, so there is no transcript to read.`,
      isError: true,
      outcome: "empty",
    }
  }

  const range = requestedRange(request)
  if (range && "error" in range) {
    return { text: `${header(read)}\n\n${range.error}`, isError: true }
  }

  // A `find` that is no string is read as none, as the panel reads it for the call's title.
  const find = typeof request.find === "string" ? request.find.trim() : ""
  if (find) return { text: renderFind(read, find, range) }
  if (range) return { text: renderRange(read, range) }

  const part = request.part ?? 1
  // A part's number written as a string is still that part.
  const index = typeof part === "number" || typeof part === "string" ? Number(part) - 1 : Number.NaN
  if (!Number.isInteger(index) || index < 0 || index >= read.parts.length) {
    return {
      text: `${header(read)}\n\nThere is no part ${JSON.stringify(part)}. The transcript has ${read.parts.length} ${read.parts.length === 1 ? "part" : "parts"}:\n${renderOutline(read.parts, -1)}`,
      isError: true,
    }
  }
  return { text: renderPart(read, index) }
}
