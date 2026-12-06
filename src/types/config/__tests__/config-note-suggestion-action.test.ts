import { describe, expect, it } from "vitest"
import { createDefaultDictionaryAction, DEFAULT_CONFIG } from "@/utils/constants/config"
import { resolveNoteSuggestionAction } from "@/utils/custom-actions"
import { configSchema } from "../config"

function createConfigWithCustomSaveAction(enabled: boolean) {
  const action = createDefaultDictionaryAction()
  if (!action) {
    throw new Error("Dictionary definition missing")
  }

  const customAction = {
    ...action,
    id: "custom-save-action",
    name: "Custom Save Action",
    enabled,
  }

  return {
    config: {
      ...DEFAULT_CONFIG,
      selectionToolbar: {
        ...DEFAULT_CONFIG.selectionToolbar,
        customActions: [customAction],
        noteSuggestion: {
          ...DEFAULT_CONFIG.selectionToolbar.noteSuggestion,
          actionId: customAction.id,
        },
      },
    },
    customAction,
  }
}

describe("Note suggestion action config", () => {
  it("accepts the built-in Dictionary even when it is disabled", () => {
    const result = configSchema.safeParse({
      ...DEFAULT_CONFIG,
      selectionToolbar: {
        ...DEFAULT_CONFIG.selectionToolbar,
        builtInActions: {
          dictionary: {
            ...DEFAULT_CONFIG.selectionToolbar.builtInActions.dictionary,
            enabled: false,
          },
        },
      },
    })

    expect(result.success).toBe(true)
  })

  it("accepts an existing custom action regardless of its enabled state", () => {
    expect(configSchema.safeParse(createConfigWithCustomSaveAction(false).config).success).toBe(
      true,
    )
    expect(configSchema.safeParse(createConfigWithCustomSaveAction(true).config).success).toBe(true)
  })

  it("keeps a Note suggestion action id that does not exist, which finds nothing where it is used", () => {
    const result = configSchema.safeParse({
      ...DEFAULT_CONFIG,
      selectionToolbar: {
        ...DEFAULT_CONFIG.selectionToolbar,
        noteSuggestion: {
          ...DEFAULT_CONFIG.selectionToolbar.noteSuggestion,
          actionId: "missing-action",
        },
      },
    })

    // Checked where it is used, not by the schema: a gone action costs only
    // the suggestion, which waits for a new pick.
    expect(result.error).toBeUndefined()
    expect(result.data?.selectionToolbar.noteSuggestion.actionId).toBe("missing-action")
    expect(resolveNoteSuggestionAction(result.data!.selectionToolbar)).toBeNull()
  })
})
