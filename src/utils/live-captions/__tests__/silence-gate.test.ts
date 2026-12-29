import { describe, expect, it } from "vitest"
import { LIVE_AUDIO } from "../protocol"
import { createSilenceGate, HANGOVER_MS, PRE_ROLL_MS } from "../silence-gate"

const SAMPLES = (LIVE_AUDIO.sampleRate * LIVE_AUDIO.chunkMs) / 1000
const chunk = (level: number) => new Int16Array(SAMPLES).fill(level).buffer
const loud = () => chunk(8_000)
const faint = () => chunk(5)
const digitalSilence = () => chunk(0)

describe("createSilenceGate", () => {
  it("sends nothing until there is sound", () => {
    const gate = createSilenceGate()
    expect(gate.push(digitalSilence())).toEqual([])
    expect(gate.isSilent()).toBe(true)
  })

  it("sends the pause after a sound, then stops", () => {
    const gate = createSilenceGate()
    gate.push(loud())
    let sent = 0
    for (let i = 0; i < 100; i++) sent += gate.push(digitalSilence()).length
    expect(sent).toBe(HANGOVER_MS / LIVE_AUDIO.chunkMs)
    expect(gate.isSilent()).toBe(true)
  })

  it("resumes with the faint start of a word, in order", () => {
    const gate = createSilenceGate()
    const faints = Array.from({ length: 20 }, faint)
    for (const quiet of faints) gate.push(quiet)
    const word = loud()
    const sent = gate.push(word)
    const preRoll = PRE_ROLL_MS / LIVE_AUDIO.chunkMs
    expect(sent).toHaveLength(preRoll + 1)
    expect(sent.every((part, i) => part === [...faints.slice(-preRoll), word][i])).toBe(true)
    expect(gate.isSilent()).toBe(false)
  })

  it("resumes after a paused player with nothing but the sound", () => {
    const gate = createSilenceGate()
    for (let i = 0; i < 20; i++) gate.push(digitalSilence())
    expect(gate.push(loud())).toHaveLength(1)
  })
})
