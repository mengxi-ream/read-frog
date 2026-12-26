import type { HostedAiModel, ProviderConfig, ProvidersConfig } from "@read-frog/providers"
import type { FeatureKey } from "@/utils/constants/feature-providers"
import type {
  BuiltInAiCreditRate,
  ProviderSelectorOption,
  SystemProviderSelectorItem,
} from "@/utils/providers/provider-display"
import {
  type BuiltInAiProviderId,
  DEFAULT_BUILT_IN_AI_MODEL_ID,
  DEFAULT_BUILT_IN_AI_PROVIDER_ID,
  DEFAULT_CHAT_PROVIDER_ID,
  getBuiltInAiModelId,
  getBuiltInAiProviderId,
  isTranslateProviderConfig,
} from "@read-frog/providers"
import readFrogLogo from "@/assets/providers/read-frog-provider.png?url&no-inline"
import { isReplacedInBuiltInAiModels } from "@/utils/hosted-ai/replaced-models"
import { isPromptableProviderConfig } from "./promptable-provider"

export {
  DEFAULT_BUILT_IN_AI_PROVIDER_ID,
  getBuiltInAiModelId,
  getBuiltInAiProviderId,
  isBuiltInAiProviderId,
} from "@read-frog/providers"
export const BUILT_IN_AI_PROVIDER_LOGO = readFrogLogo

export type ProviderCapability = FeatureKey | "customAction" | "languageDetection"
type ProviderConfigPredicate<T extends ProviderConfig = ProviderConfig> = (
  provider: ProviderConfig,
) => provider is T

/**
 * Every Built-in AI model can be picked for every one of these. Which ones an
 * account may run is the server's call, read from `hostedAi.status` (see
 * provider-availability.ts), not something a model declares here.
 */
const BUILT_IN_AI_CAPABILITIES: readonly ProviderCapability[] = [
  "pageTranslation",
  "selectionTranslation",
  "videoSubtitles",
  "inputTranslation",
  "noteSuggestion",
  "customAction",
  "languageDetection",
  "chat",
]

export interface LocalProviderRef<T extends ProviderConfig = ProviderConfig> {
  kind: "local"
  config: T
  id: string
  name: string
}

/** A Built-in AI model, which is a provider of its own. */
export interface SystemProviderRef {
  kind: "system"
  id: BuiltInAiProviderId
  /** The model's display name, or its id when no model list was at hand to name it. */
  name: string
  /** The model's id in the server's catalog. */
  model: string
}

export type ResolvedProviderRef<T extends ProviderConfig = ProviderConfig> =
  | LocalProviderRef<T>
  | SystemProviderRef

const LOCAL_PROVIDER_CAPABILITY_PREDICATES = {
  pageTranslation: isTranslateProviderConfig,
  videoSubtitles: isTranslateProviderConfig,
  selectionTranslation: isTranslateProviderConfig,
  inputTranslation: isTranslateProviderConfig,
  noteSuggestion: isPromptableProviderConfig,
  customAction: isPromptableProviderConfig,
  languageDetection: isPromptableProviderConfig,
  chat: isPromptableProviderConfig,
} as const satisfies Record<ProviderCapability, ProviderConfigPredicate>

export type ProviderConfigForCapability<C extends ProviderCapability> =
  (typeof LOCAL_PROVIDER_CAPABILITY_PREDICATES)[C] extends ProviderConfigPredicate<infer T>
    ? T
    : never

export type ProviderRefForCapability<C extends ProviderCapability> = ResolvedProviderRef<
  ProviderConfigForCapability<C>
>

export type CustomActionProviderRef = ProviderRefForCapability<"customAction">
export type SelectionTranslationProviderRef = ProviderRefForCapability<"selectionTranslation">

/** The list the extension knows of, when one is at hand: live from status, or the last one stored. */
export type BuiltInAiModelList = readonly HostedAiModel[] | null | undefined

export function isBuiltInAiCapability(capability: ProviderCapability): boolean {
  return BUILT_IN_AI_CAPABILITIES.includes(capability)
}

/** A model's display name, or its id when the list does not name it. */
export function getBuiltInAiModelName(models: BuiltInAiModelList, modelId: string): string {
  return models?.find((model) => model.id === modelId)?.name ?? modelId
}

/** The display name of a Built-in AI provider id: its model's name. */
export function getBuiltInAiProviderName(
  providerId: BuiltInAiProviderId,
  models: BuiltInAiModelList,
): string {
  const modelId = getBuiltInAiModelId(providerId)
  return modelId === null ? providerId : getBuiltInAiModelName(models, modelId)
}

/**
 * How fast `model` uses credit, with the model it is compared with named from
 * `models`, the list it came from. Undefined when the list gives no rate, as a
 * server or stored list from before rates does, or names a baseline it does
 * not list.
 */
function getBuiltInAiCreditRate(
  model: HostedAiModel,
  models: readonly HostedAiModel[],
): BuiltInAiCreditRate | undefined {
  if (!model.creditRate) {
    return undefined
  }
  const { multiple, baseline } = model.creditRate
  const baselineModel = models.find((candidate) => candidate.id === baseline)
  return baselineModel ? { multiple, baselineName: baselineModel.name } : undefined
}

/** The menu option for `model`, one of `models`, the list it came from. */
export function createBuiltInAiSelectorItem(
  model: HostedAiModel,
  models: readonly HostedAiModel[],
): SystemProviderSelectorItem {
  const creditRate = getBuiltInAiCreditRate(model, models)
  return {
    kind: "system",
    id: getBuiltInAiProviderId(model.id),
    name: model.name,
    logo: () => BUILT_IN_AI_PROVIDER_LOGO,
    model: model.id,
    vendor: model.vendor,
    tier: model.tier,
    available: model.available,
    ...(creditRate && { creditRate }),
  }
}

/**
 * An option for a model no list names. With a list at hand the model is gone
 * from it, so it cannot run; without one, nothing is known either way.
 */
function createUnlistedBuiltInAiSelectorItem(
  modelId: string,
  listKnown: boolean,
): SystemProviderSelectorItem {
  return {
    kind: "system",
    id: getBuiltInAiProviderId(modelId),
    name: modelId,
    logo: () => BUILT_IN_AI_PROVIDER_LOGO,
    model: modelId,
    ...(listKnown && { available: false }),
  }
}

/**
 * The Built-in AI options a menu offers: one per model in the list, then any
 * selected model the list does not name, so the menu still shows what is
 * selected (as unavailable) instead of a blank. With no list at all, the
 * default model and the selected ones, named by id, so a feature on Built-in
 * AI keeps a menu entry until the list arrives.
 *
 * A model listed beside the one that took its place is left out unless it is
 * selected: cloud sync reads a choice of it as the new model
 * (`READ_CONVERSIONS`), so picking it would not last.
 */
export function getBuiltInAiSelectorItems(
  builtInAiModels: BuiltInAiModelList,
  selectedProviderIds: Iterable<string> = [],
): SystemProviderSelectorItem[] {
  const selectedModelIds = [...selectedProviderIds].flatMap(
    (providerId) => getBuiltInAiModelId(providerId) ?? [],
  )
  const models = builtInAiModels ?? []
  const items = models
    .filter(
      (model) =>
        selectedModelIds.includes(model.id) || !isReplacedInBuiltInAiModels(models, model.id),
    )
    .map((model) => createBuiltInAiSelectorItem(model, models))
  const listed = new Set(items.map((item) => item.model))
  const extraModelIds = builtInAiModels
    ? selectedModelIds
    : [DEFAULT_BUILT_IN_AI_MODEL_ID, ...selectedModelIds]
  for (const modelId of extraModelIds) {
    if (!listed.has(modelId)) {
      listed.add(modelId)
      items.push(
        createUnlistedBuiltInAiSelectorItem(
          modelId,
          builtInAiModels !== null && builtInAiModels !== undefined,
        ),
      )
    }
  }
  return items
}

export function isSystemProviderId(providerId: string): boolean {
  return getBuiltInAiModelId(providerId) !== null
}

export function getLocalProviderPredicateForCapability<C extends ProviderCapability>(
  capability: C,
): ProviderConfigPredicate<ProviderConfigForCapability<C>> {
  return LOCAL_PROVIDER_CAPABILITY_PREDICATES[capability] as ProviderConfigPredicate<
    ProviderConfigForCapability<C>
  >
}

export function isLocalProviderConfigCompatibleWithCapability<C extends ProviderCapability>(
  capability: C,
  providerConfig: ProviderConfig,
): providerConfig is ProviderConfigForCapability<C> {
  return getLocalProviderPredicateForCapability(capability)(providerConfig)
}

/** The Built-in AI model a fresh install runs a capability on: Chat has its own. */
export function getDefaultBuiltInAiProviderId(capability: ProviderCapability): BuiltInAiProviderId {
  return capability === "chat" ? DEFAULT_CHAT_PROVIDER_ID : DEFAULT_BUILT_IN_AI_PROVIDER_ID
}

/**
 * The Built-in AI provider ids that can run a capability: one per model in the
 * list, or, with no list at hand, the capability's default model's, so a
 * caller that only needs "some Built-in AI" still has one to offer.
 */
export function getSystemProviderIdsForCapability(
  capability: ProviderCapability,
  models?: BuiltInAiModelList,
): string[] {
  if (!isBuiltInAiCapability(capability)) {
    return []
  }
  return models
    ? models.map((model) => getBuiltInAiProviderId(model.id))
    : [getDefaultBuiltInAiProviderId(capability)]
}

/**
 * Whether a stored provider id can serve a capability. Any well-formed Built-in
 * AI id passes, whether or not a model list names it: the list comes from the
 * network, and a choice must not be refused or dropped because the server
 * dropped a model or could not be reached. A model that cannot run fails at
 * run time, and the UI marks it unavailable.
 */
export function doesProviderSupportsCapability(
  capability: ProviderCapability,
  providersConfig: ProvidersConfig,
  providerId: string,
  options: { requireEnable?: boolean } = {},
): boolean {
  const providerConfig = providersConfig.find((provider) => provider.id === providerId)
  if (providerConfig) {
    return (
      (!options.requireEnable || providerConfig.enabled) &&
      isLocalProviderConfigCompatibleWithCapability(capability, providerConfig)
    )
  }

  return isSystemProviderId(providerId) && isBuiltInAiCapability(capability)
}

export function getProviderIdsForCapability(
  capability: ProviderCapability,
  providersConfig: ProvidersConfig,
  options: { requireEnable?: boolean; builtInAiModels?: BuiltInAiModelList } = {},
): string[] {
  const localIds = providersConfig
    .filter(
      (provider) =>
        (!options.requireEnable || provider.enabled) &&
        isLocalProviderConfigCompatibleWithCapability(capability, provider),
    )
    .map((provider) => provider.id)

  return [...localIds, ...getSystemProviderIdsForCapability(capability, options.builtInAiModels)]
}

/**
 * The options a provider menu offers: one per Built-in AI model (see
 * `getBuiltInAiSelectorItems` for the ones the list does not name), then the
 * user's own.
 */
export function getSelectableProvidersForCapability(
  capability: ProviderCapability,
  providersConfig: ProvidersConfig,
  builtInAiModels: BuiltInAiModelList,
  selectedProviderIds: Iterable<string> = [],
): ProviderSelectorOption[] {
  const systemProviders = isBuiltInAiCapability(capability)
    ? getBuiltInAiSelectorItems(builtInAiModels, selectedProviderIds)
    : []

  const localProviders = providersConfig.filter(
    (provider) =>
      provider.enabled && isLocalProviderConfigCompatibleWithCapability(capability, provider),
  )

  return [...systemProviders, ...localProviders]
}

/**
 * Whether a feature can run on the provider it resolved: one that exists and,
 * for a provider of the user's own, is turned on. The config schema does not
 * check a feature's choice (a provider deleted or turned off here, or on a
 * device that synced, leaves it pointing nowhere), so each feature checks it
 * where it runs and does without it there: page, selection and input
 * translation and subtitles ask for a new choice (subtitles hold their lines
 * until the provider changes), and language detection falls back to the
 * detection that needs none.
 */
export function isUsableProviderRef<T extends ResolvedProviderRef>(
  provider: T | null | undefined,
): provider is T {
  return !!provider && (provider.kind !== "local" || provider.config.enabled)
}

/**
 * `builtInAiModels` only names a Built-in AI ref: resolution itself never
 * depends on a model list, so a stored model resolves (and runs, or fails with
 * the server's own answer) even while the list is unknown.
 */
export function resolveProviderRefForCapability<C extends ProviderCapability>(
  capability: C,
  providersConfig: ProvidersConfig,
  providerId: string,
  builtInAiModels?: BuiltInAiModelList,
): ProviderRefForCapability<C> | null {
  const providerConfig = providersConfig.find((provider) => provider.id === providerId)
  if (providerConfig) {
    if (!isLocalProviderConfigCompatibleWithCapability(capability, providerConfig)) {
      return null
    }

    return {
      kind: "local",
      config: providerConfig,
      id: providerConfig.id,
      name: providerConfig.name,
    }
  }

  const model = getBuiltInAiModelId(providerId)
  if (model === null || !isBuiltInAiCapability(capability)) {
    return null
  }

  return {
    kind: "system",
    id: getBuiltInAiProviderId(model),
    name: getBuiltInAiModelName(builtInAiModels, model),
    model,
  }
}
