/**
 * Migration script from v165 to v166.
 *
 * Adds the fourth built-in action, Sentence Analysis (with Vocabulary):
 * Sentence Analysis with the sentence's new words listed under the
 * translation. Like the other built-in actions, the action itself (prompt,
 * fields, card) is code-owned and generated at read time; only its state is
 * stored.
 *
 * - `selectionToolbar.builtInActions.sentenceAnalysisWords`: as a new install
 *   has it: turned off, without a shortcut, on Built-in AI's default model.
 *   Not on the model Sentence Analysis or the Dictionary runs on: cloud sync
 *   knows a built-in action by its defaults, so a value taken from another
 *   field would go up from every updated device as a change of the user's
 *   (SYNC.md: upgrading writes nothing to the cloud).
 *
 * `selectionToolbar.order` is left as it is: the schema's parse gives the
 * action its place there, after Sentence Analysis, as it does for an order
 * that comes from another browser.
 *
 * A UI context that loaded ahead of this migration and saved a setting has
 * stored the schema's default state, with the config still marked v165: a
 * state that is there is kept. A config that has one (a second run) is
 * returned by identity; one without a `builtInActions` object is left for the
 * schema parse that follows to report.
 *
 * IMPORTANT: This is a frozen snapshot. All ids and defaults are hardcoded
 * inline; it imports nothing from the evolving application code.
 */

const BUILT_IN_AI_PROVIDER_ID = "read-frog-ai:claude-haiku-5-5"

function isObject(value: any): value is Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

export function migrate(oldConfig: any): any {
  if (!isObject(oldConfig)) {
    return oldConfig
  }

  const selectionToolbar = oldConfig.selectionToolbar
  if (!isObject(selectionToolbar) || !isObject(selectionToolbar.builtInActions)) {
    return oldConfig
  }

  const builtInActions = selectionToolbar.builtInActions
  if (Object.hasOwn(builtInActions, "sentenceAnalysisWords")) {
    return oldConfig
  }

  return {
    ...oldConfig,
    selectionToolbar: {
      ...selectionToolbar,
      builtInActions: {
        ...builtInActions,
        sentenceAnalysisWords: { enabled: false, providerId: BUILT_IN_AI_PROVIDER_ID },
      },
    },
  }
}
