// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest"
import { findPlayers, isUnreadable, playersToAdd, reportPlayers } from "../players"

interface PlayerState {
  paused?: boolean
  muted?: boolean
  volume?: number
  width?: number
  currentSrc?: string
}

function player({
  paused = false,
  muted = false,
  volume = 1,
  width = 10,
  currentSrc = "",
}: PlayerState = {}) {
  const video = document.createElement("video")
  const values = { paused, ended: false, clientWidth: width, clientHeight: 1, currentSrc }
  for (const [key, value] of Object.entries(values)) Object.defineProperty(video, key, { value })
  video.muted = muted
  video.volume = volume
  return video
}

beforeEach(() => document.body.replaceChildren())

describe("findPlayers", () => {
  it("looks inside shadow roots", () => {
    const host = document.createElement("div")
    const [outside, inside] = [player(), player()]
    host.attachShadow({ mode: "open" }).append(inside)
    document.body.append(outside, host)
    expect(findPlayers()).toEqual([outside, inside])
  })
})

describe("playersToAdd", () => {
  it("takes every player the reader hears, as a call has one per speaker", () => {
    const [first, second, muted] = [player(), player(), player({ muted: true })]
    expect(playersToAdd([first, second, muted], new Set([first]))).toEqual([second])
  })

  it("takes the largest muted player when nothing is heard", () => {
    const [small, large] = [player({ muted: true }), player({ volume: 0, width: 99 })]
    expect(playersToAdd([small, large], new Set())).toEqual([large])
  })

  it("adds no muted player beside one it already listens to", () => {
    const current = player({ muted: true })
    expect(playersToAdd([current, player({ muted: true, width: 99 })], new Set([current]))).toEqual(
      [],
    )
  })

  it("waits for a paused player", () => {
    expect(playersToAdd([player({ paused: true })], new Set())).toEqual([])
  })
})

describe("reportPlayers", () => {
  it.each([
    { players: [], report: null },
    { players: [player({ paused: true })], report: { readiness: "paused", area: 10 } },
    { players: [player({ muted: true, width: 5 })], report: { readiness: "muted", area: 5 } },
    {
      players: [player({ paused: true, width: 99 }), player()],
      report: { readiness: "audible", area: 99 },
    },
  ])("reports $report", ({ players, report }) => {
    expect(reportPlayers(players)).toEqual(report)
  })
})

describe("isUnreadable", () => {
  it.each([
    { currentSrc: "https://cdn.example/a.mp4", unreadable: true },
    { currentSrc: `${location.origin}/a.mp4`, unreadable: false },
    { currentSrc: `blob:${location.origin}/1`, unreadable: false },
    { currentSrc: "", unreadable: false },
  ])("$currentSrc: $unreadable", ({ currentSrc, unreadable }) => {
    expect(isUnreadable(player({ currentSrc }))).toBe(unreadable)
  })

  it("reads another site's file that was asked for with CORS", () => {
    const video = player({ currentSrc: "https://cdn.example/a.mp4" })
    video.crossOrigin = "anonymous"
    expect(isUnreadable(video)).toBe(false)
  })
})
