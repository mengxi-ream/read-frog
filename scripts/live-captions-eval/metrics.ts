import type { Recording, RunEvent, Segment, Term, TranslationEvent } from "./recording.ts"

const isUnspaced = (language: string) => /^(?:ja|zh|cmn|yue|th)\b/i.test(language)

/** The units a text is compared in: words, or characters where words are not spaced. */
export function toUnits(text: string, language: string): string[] {
  const plain = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/(?<=\d),(?=\d{3})/g, "")
    .replace(/[^\p{L}\p{N}\p{M}\s.]|\.(?!\d)/gu, " ")
  if (isUnspaced(language)) return Array.from(plain.replace(/\s+/g, ""))
  return plain.split(/\s+/).filter(Boolean)
}

interface Alignment {
  edits: number
  /**
   * For each reference unit, how many hypothesis units have gone by once it is heard, right or
   * wrong. None for a unit that was missed.
   */
  positions: (number | undefined)[]
}

export function align(reference: string[], hypothesis: string[]): Alignment {
  const width = hypothesis.length + 1
  const costs = new Uint32Array((reference.length + 1) * width)
  for (let j = 0; j < width; j++) costs[j] = j
  for (let i = 1; i <= reference.length; i++) {
    costs[i * width] = i
    for (let j = 1; j < width; j++) {
      const change = reference[i - 1] === hypothesis[j - 1] ? 0 : 1
      costs[i * width + j] = Math.min(
        costs[(i - 1) * width + j - 1]! + change,
        costs[(i - 1) * width + j]! + 1,
        costs[i * width + j - 1]! + 1,
      )
    }
  }

  const positions = Array.from<number | undefined>({ length: reference.length })
  let i = reference.length
  let j = hypothesis.length
  while (i > 0) {
    const cost = costs[i * width + j]!
    const change = j > 0 && reference[i - 1] === hypothesis[j - 1] ? 0 : 1
    if (j > 0 && cost === costs[(i - 1) * width + j - 1]! + change) {
      positions[i - 1] = j
      i--
      j--
    } else if (cost === costs[(i - 1) * width + j]! + 1) {
      i--
    } else {
      j--
    }
  }
  return { edits: costs[costs.length - 1]!, positions }
}

/** The part of a text that chrF compares, as counts of its runs of `size` characters. */
function countRuns(text: string, size: number): Map<string, number> {
  const chars = Array.from(text.normalize("NFKC").replace(/\s+/g, ""))
  const counts = new Map<string, number>()
  for (let i = 0; i + size <= chars.length; i++) {
    const run = chars.slice(i, i + size).join("")
    counts.set(run, (counts.get(run) ?? 0) + 1)
  }
  return counts
}

/** chrF2 with runs of up to 6 characters, 0 to 100. Needs no word splitting, so suits Chinese. */
export function chrF(reference: string, hypothesis: string): number {
  const beta = 2
  let precision = 0
  let recall = 0
  let sizes = 0
  for (let size = 1; size <= 6; size++) {
    const expected = countRuns(reference, size)
    const actual = countRuns(hypothesis, size)
    const expectedTotal = [...expected.values()].reduce((sum, count) => sum + count, 0)
    const actualTotal = [...actual.values()].reduce((sum, count) => sum + count, 0)
    if (!expectedTotal || !actualTotal) continue
    let matches = 0
    for (const [run, count] of actual) matches += Math.min(count, expected.get(run) ?? 0)
    precision += matches / actualTotal
    recall += matches / expectedTotal
    sizes++
  }
  if (!sizes || precision + recall === 0) return 0
  precision /= sizes
  recall /= sizes
  return (100 * (1 + beta ** 2) * precision * recall) / (beta ** 2 * precision + recall)
}

/** What was shown for each line, in the order of the lines and not of their translations. */
export function getLines(events: RunEvent[]): TranslationEvent[][] {
  const lines = new Map<number, TranslationEvent[]>()
  for (const event of events) {
    if (event.type !== "translation") continue
    const line = lines.get(event.line)
    if (line) line.push(event)
    else lines.set(event.line, [event])
  }
  return [...lines].toSorted(([a], [b]) => a - b).map(([, line]) => line)
}

/**
 * Shown characters that were taken back, for each one that stayed. Google's "normalized erasure":
 * adding to the end of a line is free, a change costs all that follows it.
 */
export function getRewriting(events: RunEvent[]): number {
  let erased = 0
  let kept = 0
  for (const line of getLines(events)) {
    let shown: string[] = []
    for (const event of line) {
      const next = Array.from(event.text)
      let common = 0
      while (common < shown.length && shown[common] === next[common]) common++
      erased += shown.length - common
      shown = next
    }
    kept += shown.length
  }
  return kept ? erased / kept : 0
}

/** Lines whose source has a term, and those of them whose translation has a right word for it. */
export function countTerms(events: RunEvent[], terms: Term[]) {
  let found = 0
  let right = 0
  const lines = getLines(events).map((line) => line.at(-1)!)
  for (const term of terms) {
    for (const line of lines) {
      if (!line.source.toLowerCase().includes(term.source.toLowerCase())) continue
      found++
      const text = line.text.toLowerCase()
      if (term.accepted.some((word) => text.includes(word.toLowerCase()))) right++
    }
  }
  return { found, right }
}

export interface Percentiles {
  p50: number
  p95: number
  count: number
}

export function getPercentiles(values: number[]): Percentiles | undefined {
  if (!values.length) return undefined
  const sorted = values.toSorted((a, b) => a - b)
  const at = (share: number) => sorted[Math.ceil(share * sorted.length) - 1]!
  return { p50: at(0.5), p95: at(0.95), count: sorted.length }
}

/** When each unit of the reference was said, spread evenly over its segment. */
function getSpokenTimes(reference: Segment[], language: string) {
  return reference.flatMap((segment) => {
    const units = toUnits(segment.text, language)
    const length = (segment.endMs - segment.startMs) / units.length
    return units.map((_, index) => ({
      startMs: segment.startMs + index * length,
      endMs: segment.startMs + (index + 1) * length,
    }))
  })
}

function getDelays(recording: Recording, events: RunEvent[], finals: string[]) {
  const language = recording.sourceLanguage
  const referenceUnits = recording.reference.flatMap((segment) => toUnits(segment.text, language))
  const spoken = getSpokenTimes(recording.reference, language)

  // Recognition: from a word being said to the transcript first reaching that far.
  const { positions } = align(
    referenceUnits,
    finals.flatMap((text) => toUnits(text, language)),
  )
  const reached: { units: number; atMs: number }[] = []
  let finished = 0
  let furthest = 0
  for (const event of events) {
    if (event.type !== "transcript") continue
    const units = finished + toUnits(event.text, language).length
    if (event.final) finished = units
    if (units > furthest) {
      furthest = units
      reached.push({ units, atMs: event.atMs })
    }
  }
  const recognition: number[] = []
  let step = 0
  positions.forEach((position, index) => {
    if (position === undefined) return
    while (step < reached.length && reached[step]!.units < position) step++
    if (step < reached.length) recognition.push(reached[step]!.atMs - spoken[index]!.endMs)
  })

  // Translation: from a sentence's first and last word being said to its line on screen.
  const lines = getLines(events)
  const lineUnits = lines.map((line) => toUnits(line.at(-1)!.source, language))
  const linePositions = align(referenceUnits, lineUnits.flat()).positions
  const lineFirst: number[] = []
  const lineFinal: number[] = []
  const words: number[] = []
  let offset = 0
  lines.forEach((line, index) => {
    const start = offset
    offset += lineUnits[index]!.length
    const isInLine = (position?: number) =>
      position !== undefined && position > start && position <= offset
    const first = linePositions.findIndex(isInLine)
    const last = linePositions.findLastIndex(isInLine)
    if (first < 0) return
    linePositions.forEach((position, unit) => {
      if (!isInLine(position)) return
      const shown = line.find(
        (event) =>
          event.final ||
          (event.complete && toUnits(event.source, language).length >= position! - start),
      )
      words.push(shown ? shown.atMs - spoken[unit]!.endMs : Infinity)
    })
    const shown = line.find((event) => event.text.trim())
    if (shown) lineFirst.push(shown.atMs - spoken[first]!.startMs)
    const final = line.findLast((event) => event.final)
    if (final) lineFinal.push(final.atMs - spoken[last]!.endMs)
  })

  const firstShown = events.find((event) => event.type === "translation" && event.text.trim())
  return {
    firstTranslationMs: firstShown && firstShown.atMs - recording.reference[0]!.startMs,
    recognitionMs: getPercentiles(recognition),
    wordMs: getPercentiles(words),
    lineFirstMs: getPercentiles(lineFirst),
    lineFinalMs: getPercentiles(lineFinal),
  }
}

export interface Scores {
  /** Word errors for spaced languages, character errors for the others, over the reference. */
  errorRate: number
  chrF?: number
  terms: { found: number; right: number }
  rewriting: number
  firstTranslationMs?: number
  recognitionMs?: Percentiles
  /** From a word being said to a translation that takes it in. Infinite if there never was one. */
  wordMs?: Percentiles
  lineFirstMs?: Percentiles
  lineFinalMs?: Percentiles
}

export function score(recording: Recording, events: RunEvent[]): Scores {
  if (!recording.reference.length) throw new Error(`${recording.id} has no reference text`)
  const language = recording.sourceLanguage
  const latest = new Map<string, string>()
  for (const event of events) {
    if (event.type === "transcript") latest.set(event.utterance, event.text)
  }
  // An utterance cut off by the end of the run has no final transcript, but was shown.
  const finals = [...latest.values()]
  const reference = recording.reference.flatMap((segment) => toUnits(segment.text, language))
  const { edits } = align(
    reference,
    finals.flatMap((text) => toUnits(text, language)),
  )
  const translated = getLines(events).map((line) => line.at(-1)!.text)
  return {
    errorRate: edits / reference.length,
    chrF:
      recording.translation &&
      chrF(recording.translation.map((segment) => segment.text).join(""), translated.join("")),
    terms: countTerms(events, recording.terms),
    rewriting: getRewriting(events),
    ...getDelays(recording, events, finals),
  }
}
