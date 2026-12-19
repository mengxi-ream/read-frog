import { describe, expect, it } from "vitest"
import { createNoteSaveCompletedEvent } from "../analytics"

const COMPLETION = {
  surface: "selection_toolbar" as const,
  saveSource: "custom_action" as const,
  noteCount: 1,
  path: "create_notebase" as const,
  isGuide: true,
  startedAt: 1_000,
}

describe("createNoteSaveCompletedEvent", () => {
  it("describes a save that reached the Notebase", () => {
    expect(createNoteSaveCompletedEvent(COMPLETION)).toEqual({
      feature: "note_save",
      surface: "selection_toolbar",
      startedAt: 1_000,
      provider: "unknown",
      backend_kind: "unknown",
      action_id: "save_completed",
      save_source: "custom_action",
      note_count: 1,
      path: "create_notebase",
      is_guide: true,
      destination: "notebase",
      outcome: "success",
    })
  })

  it("names the app a save went to, and says when the app already had the note", () => {
    expect(
      createNoteSaveCompletedEvent({ ...COMPLETION, destination: "anki", duplicate: true }),
    ).toMatchObject({ destination: "anki", duplicate: true })
    expect(
      createNoteSaveCompletedEvent({ ...COMPLETION, destination: "maimemo", duplicate: false }),
    ).not.toHaveProperty("duplicate")
  })

  it("carries the failure reason of a save that did not", () => {
    expect(
      createNoteSaveCompletedEvent({ ...COMPLETION, failureReason: "note_limit" }),
    ).toMatchObject({ outcome: "failure", failure_reason: "note_limit" })
  })
})
