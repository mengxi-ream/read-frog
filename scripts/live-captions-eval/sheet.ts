import type { Recording, RunEvent } from "./recording.ts"
import { createHash } from "node:crypto"
import { align, toUnits } from "./metrics.ts"

interface Run {
  recording: Recording
  name: string
  events: RunEvent[]
}

const quote = (value: string) => `"${value.replaceAll('"', '""')}"`

/** A run's finished translation, sorted into the reference segments its lines end in. */
function getTextBySegment({ recording, events }: Run): string[] {
  const { reference, sourceLanguage } = recording
  const segmentOfUnit = reference.flatMap((segment, index) =>
    toUnits(segment.text, sourceLanguage).map(() => index),
  )
  const lines = new Map<string, Extract<RunEvent, { type: "translation" }>>()
  for (const event of events) if (event.type === "translation") lines.set(event.line, event)
  const lineUnits = [...lines.values()].map((line) => toUnits(line.source, sourceLanguage))
  const { positions } = align(
    reference.flatMap((segment) => toUnits(segment.text, sourceLanguage)),
    lineUnits.flat(),
  )

  const texts = reference.map(() => "")
  let end = 0
  ;[...lines.values()].forEach((line, index) => {
    end += lineUnits[index]!.length
    const unit = positions.findLastIndex((position) => position <= end)
    const segment = segmentOfUnit[Math.max(0, unit)]!
    texts[segment] = [texts[segment], line.text].filter(Boolean).join(" ")
  })
  return texts
}

/**
 * A table for a person to score translations 1 to 5 without knowing whose they are. The order is
 * shuffled in each row, by a hash so that the same runs always give the same sheet.
 */
export function createBlindSheet(runs: Run[]) {
  const rows: string[] = []
  const key: Record<string, string[]> = {}
  const byRecording = Map.groupBy(runs, (run) => run.recording.id)
  const columns = Math.max(...[...byRecording.values()].map((group) => group.length))
  for (const [id, group] of byRecording) {
    const texts = new Map(group.map((run) => [run.name, getTextBySegment(run)]))
    group[0]!.recording.reference.forEach((segment, index) => {
      const row = `${id}#${index + 1}`
      const hash = (name: string) => createHash("sha256").update(`${row} ${name}`).digest("hex")
      const names = group.map((run) => run.name).toSorted((a, b) => hash(a).localeCompare(hash(b)))
      key[row] = names
      const cells = Array.from({ length: columns }, (_, column) => {
        const name = names[column]
        return [name === undefined ? "" : texts.get(name)![index]!, ""]
      })
      rows.push([row, segment.text, ...cells.flat()].map(quote).join(","))
    })
  }
  const header = [
    "编号",
    "原文",
    ...Array.from({ length: columns }, (_, column) => {
      const label = String.fromCodePoint(65 + column)
      return [`译文 ${label}`, `${label} 评分（1–5）`]
    }).flat(),
  ]
  return { sheet: `${[header.map(quote).join(","), ...rows].join("\r\n")}\r\n`, key }
}
