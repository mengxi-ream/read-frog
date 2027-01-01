import { createHash } from "node:crypto"
import { expect, it, vi } from "vitest"

// The real i18n, with the real locale files: what a built-in action sends is
// its text in the interface language.
vi.unmock("@/utils/i18n")

/**
 * What the three built-in actions send Built-in AI in every interface
 * language, with placeholders for the page's text and the target language.
 */
const BUILT_IN_ACTIONS_FINGERPRINT =
  "e0690964c292077db3ec86feffc062e44ac3f3289bcbc1bb6c6d738a9b87c9fb"

const PLACEHOLDERS = {
  selection: "<selection>",
  paragraphs: "<paragraphs>",
  targetLanguage: "<targetLanguage>",
  webTitle: "<webTitle>",
  webUrl: "<webUrl>",
  webContent: "<webContent>",
}

it("sends Built-in AI the built-in actions the server knows", async () => {
  const { initI18n, setUiLanguage } = await import("@/utils/i18n")
  const { SUPPORTED_UI_LOCALES } = await import("@/utils/i18n/locales")
  const { getBuiltInActions } = await import("@/utils/custom-actions")
  const { DEFAULT_CONFIG } = await import("@/utils/constants/config")
  const { buildCustomActionExecutionRequest } = await import("@/utils/custom-action-request")

  await initI18n("en")
  const sent = []
  for (const locale of SUPPORTED_UI_LOCALES) {
    await setUiLanguage(locale)
    for (const action of getBuiltInActions(DEFAULT_CONFIG.selectionToolbar)) {
      const { payload } = buildCustomActionExecutionRequest({
        analyticsSurface: "selection_toolbar",
        executionContext: {
          action,
          provider: {
            kind: "system",
            id: "read-frog-ai:gpt-6-luna",
            name: "GPT-6 Luna",
            model: "gpt-6-luna",
          },
          targetCode: "en",
          promptTokens: PLACEHOLDERS,
        },
      })
      // Text, not the keys a mocked i18n would give.
      expect(payload.instructions).not.toContain("options.selectionToolbar")
      sent.push([locale, action.id, payload.instructions, payload.prompt, payload.outputSchema])
    }
  }
  await setUiLanguage("en")

  const fingerprint = createHash("sha256").update(JSON.stringify(sent)).digest("hex")
  // A guest's custom action runs on Built-in AI only when the server knows
  // its text as a built-in action's, so a change here has to reach the server
  // before it reaches a release. In read-frog-monorepo, from packages/api:
  // `node scripts/generate-built-in-action-catalog.mts <this checkout> <this branch>`,
  // merge and deploy the API. Then put the new fingerprint here.
  expect(fingerprint, "a built-in action's text changed: see the comment above").toBe(
    BUILT_IN_ACTIONS_FINGERPRINT,
  )
})
