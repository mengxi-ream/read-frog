/**
 * Built-in AI models a newer one took the place of, old id to new. The server
 * answers for the old id with the new model, and lists the old one a while
 * longer only for extensions from before the config migration that moved its
 * choices (v161).
 */
const REPLACED_MODELS: Readonly<Record<string, string>> = {
  "claude-sonnet-5-5": "claude-sonnet-5-6",
}

/** The model `modelId` took the place of, if any. */
export function getReplacedBuiltInAiModelId(modelId: string): string | undefined {
  return Object.keys(REPLACED_MODELS).find((old) => REPLACED_MODELS[old] === modelId)
}

/** Whether `models` lists both this model and the one that took its place. */
export function isReplacedInBuiltInAiModels(
  models: readonly { id: string }[],
  modelId: string,
): boolean {
  const replacement = Object.hasOwn(REPLACED_MODELS, modelId) ? REPLACED_MODELS[modelId] : undefined
  return replacement !== undefined && models.some((model) => model.id === replacement)
}
