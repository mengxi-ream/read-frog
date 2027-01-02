/**
 * Migration script from v165 to v166.
 *
 * Tensdaq is no longer a provider type of its own: each Tensdaq provider
 * becomes a Custom Chat Complete one (`openai-compatible`), which sends the
 * same requests. It keeps its id, which the features and the actions name it
 * by, its API key and everything else set for it.
 *
 * - A Custom Chat Complete provider has no model list, so the model its
 *   requests go to becomes its custom model: the typed one only while
 *   `isCustomModel` is on, as a typed model stays stored after the user goes
 *   back to the list. With it on and nothing typed, requests had no model and
 *   failed: that one gets the model on the list.
 * - An empty `baseURL`, which no request can go to, becomes Tensdaq's.
 *
 * IMPORTANT: This is a frozen snapshot. All values are hardcoded inline; it
 * imports nothing from the evolving application code.
 */

function isObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

// The three below are exported for the read conversions that read the cloud's copy of a
// Tensdaq provider the same way.

/** The models Tensdaq's list had. */
export const TENSDAQ_MODELS: readonly string[] = ["Qwen3-30B-A3B-Instruct-2507", "deepseek-v3.1"]

/** A model of Tensdaq's as a custom model. One that is in that form already is returned as it is. */
export function toCustomModel(model: unknown) {
  const stored = isObject(model) ? model : {}
  if (stored.model === "use-custom-model") return stored
  const typed = stored.isCustomModel === true ? nonEmpty(stored.customModel) : undefined
  return {
    model: "use-custom-model",
    isCustomModel: true,
    customModel: typed ?? nonEmpty(stored.model) ?? null,
  }
}

export function toTensdaqBaseURL(baseURL: unknown): string {
  return typeof baseURL === "string" && baseURL.trim() !== ""
    ? baseURL
    : "https://tensdaq-api.x-aio.com/v1"
}

function migrateProvider(provider: unknown): unknown {
  if (!isObject(provider) || provider.provider !== "tensdaq") return provider
  return {
    ...provider,
    provider: "openai-compatible",
    model: toCustomModel(provider.model),
    baseURL: toTensdaqBaseURL(provider.baseURL),
  }
}

export function migrate(oldConfig: any): any {
  if (!isObject(oldConfig) || !Array.isArray(oldConfig.providersConfig)) return oldConfig
  return { ...oldConfig, providersConfig: oldConfig.providersConfig.map(migrateProvider) }
}
