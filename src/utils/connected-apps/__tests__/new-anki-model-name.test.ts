import { describe, expect, it, vi } from "vitest"
import { pickNewAnkiModelName } from "../action-settings"

const FIELDS = ["Term", "Definition", "Source"]

function fieldsOf(models: Record<string, string[]>) {
  return vi.fn<(modelName: string) => Promise<string[] | null>>(
    async (modelName) => models[modelName] ?? null,
  )
}

describe("pickNewAnkiModelName", () => {
  it("keeps the name Anki doesn't have yet", async () => {
    const getModelFields = fieldsOf({})

    await expect(
      pickNewAnkiModelName("Read Frog · Dictionary", FIELDS, ["Basic"], getModelFields),
    ).resolves.toBe("Read Frog · Dictionary")
    expect(getModelFields).not.toHaveBeenCalled()
  })

  it("reuses a note type of that name that has every field, as an earlier save made it", async () => {
    await expect(
      pickNewAnkiModelName(
        "Read Frog · Dictionary",
        FIELDS,
        ["Basic", "Read Frog · Dictionary"],
        fieldsOf({ "Read Frog · Dictionary": [...FIELDS, "Extra"] }),
      ),
    ).resolves.toBe("Read Frog · Dictionary")
  })

  // A field the action gained after the first save: the note type made then
  // lacks it, and is never changed, so saving into it would always fail.
  it("numbers the name when Anki's note type of that name lacks a field", async () => {
    await expect(
      pickNewAnkiModelName(
        "Read Frog · Dictionary",
        [...FIELDS, "Example"],
        ["Read Frog · Dictionary"],
        fieldsOf({ "Read Frog · Dictionary": FIELDS }),
      ),
    ).resolves.toBe("Read Frog · Dictionary 2")
  })

  it("skips numbered names taken by note types that lack a field too", async () => {
    await expect(
      pickNewAnkiModelName(
        "Read Frog · Dictionary",
        [...FIELDS, "Example"],
        ["Read Frog · Dictionary", "Read Frog · Dictionary 2", "Read Frog · Dictionary 3"],
        fieldsOf({
          "Read Frog · Dictionary": FIELDS,
          "Read Frog · Dictionary 2": ["Front", "Back"],
          "Read Frog · Dictionary 3": [...FIELDS, "Example"],
        }),
      ),
    ).resolves.toBe("Read Frog · Dictionary 3")
  })

  it("moves past a name whose fields Anki doesn't say", async () => {
    await expect(
      pickNewAnkiModelName(
        "Read Frog · Dictionary",
        FIELDS,
        ["Read Frog · Dictionary"],
        fieldsOf({}),
      ),
    ).resolves.toBe("Read Frog · Dictionary 2")
  })
})
