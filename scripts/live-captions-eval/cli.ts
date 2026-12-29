import type { Percentiles, Scores } from "./metrics.ts"
import type { Recording, Term } from "./recording.ts"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import process from "node:process"
import { score } from "./metrics.ts"
import { parseRun, parseSrt } from "./recording.ts"
import { createBlindSheet } from "./sheet.ts"

interface ManifestEntry {
  id: string
  sourceLanguage: string
  targetLanguage: string
  terms?: Term[]
}

function readRecordings(directory: string): Recording[] {
  const manifest = JSON.parse(
    readFileSync(path.join(directory, "manifest.json"), "utf8"),
  ) as ManifestEntry[]
  return manifest.map((entry) => {
    const translation = path.join(directory, `${entry.id}.${entry.targetLanguage}.srt`)
    return {
      ...entry,
      terms: entry.terms ?? [],
      reference: parseSrt(
        readFileSync(path.join(directory, `${entry.id}.${entry.sourceLanguage}.srt`), "utf8"),
      ),
      translation: existsSync(translation)
        ? parseSrt(readFileSync(translation, "utf8"))
        : undefined,
    }
  })
}

const seconds = (ms: number | undefined) => {
  if (ms === undefined) return "–"
  return Number.isFinite(ms) ? (ms / 1000).toFixed(1) : "没有译文"
}
const pair = (value: Percentiles | undefined) =>
  value ? `${seconds(value.p50)} / ${seconds(value.p95)}` : "–"

function toRow(recording: string, run: string, scores: Scores): string {
  const { found, right } = scores.terms
  return `| ${[
    recording,
    run,
    `${(scores.errorRate * 100).toFixed(1)}%`,
    scores.chrF?.toFixed(1) ?? "–",
    found ? `${right}/${found}` : "–",
    scores.rewriting.toFixed(2),
    seconds(scores.firstTranslationMs),
    pair(scores.recognitionMs),
    pair(scores.wordMs),
    pair(scores.lineFirstMs),
    pair(scores.lineFinalMs),
  ].join(" | ")} |`
}

const HEADER = `| 录音 | 方案 | 识别错误率 | 译文 chrF | 术语正确 | 改写量 | 第一条译文（秒） | 识别延迟 p50 / p95 | 说出口到译文 p50 / p95 | 每句首次出译文 p50 / p95 | 每句定稿 p50 / p95 |
|---|---|---|---|---|---|---|---|---|---|---|`

function main() {
  const [command, recordingsDirectory, runsDirectory, output] = process.argv.slice(2)
  if (!["report", "sheet"].includes(command ?? "") || !recordingsDirectory || !runsDirectory) {
    throw new Error("Usage: node cli.ts <report|sheet> <recordings> <runs> [output]")
  }

  const recordings = readRecordings(recordingsDirectory)
  const runNames = readdirSync(runsDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  const runs = recordings.flatMap((recording) =>
    runNames.flatMap((name) => {
      const file = path.join(runsDirectory, name, `${recording.id}.jsonl`)
      if (!existsSync(file)) return []
      return [{ recording, name, events: parseRun(readFileSync(file, "utf8")) }]
    }),
  )
  if (!runs.length) throw new Error(`No runs of these recordings in ${runsDirectory}`)

  if (command === "report") {
    const rows = runs.map((run) =>
      toRow(run.recording.id, run.name, score(run.recording, run.events)),
    )
    const report = [HEADER, ...rows].join("\n")
    if (output) writeFileSync(output, `${report}\n`)
    else process.stdout.write(`${report}\n`)
    return
  }

  const { sheet, key } = createBlindSheet(runs)
  const base = output ?? "blind-sheet"
  writeFileSync(`${base}.csv`, `\uFEFF${sheet}`)
  writeFileSync(`${base}.key.json`, `${JSON.stringify(key, null, 2)}\n`)
}

main()
