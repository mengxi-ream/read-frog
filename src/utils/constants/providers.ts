import type {
  AllProviderTypes,
  APIProviderTypes,
  CustomModelOnlyProviderTypes,
  ProviderAttribution,
  ProviderInfo,
  ProvidersConfig,
} from "@read-frog/providers"
import type { Theme } from "@/types/config/theme"
import {
  API_PROVIDER_TYPES,
  DEFAULT_PROVIDER_CONFIG_LIST,
  isAPIProviderConfig,
  isCustomModelOnlyProvider,
  NON_API_TRANSLATE_PROVIDERS,
  PROVIDER_INFO,
  PURE_TRANSLATE_PROVIDERS,
  TRANSLATE_PROVIDER_TYPES,
} from "@read-frog/providers"
import { camelCase } from "case-anything"
import customProviderLogo from "@/assets/providers/custom-provider.svg?url&no-inline"
import customResponsesLogo from "@/assets/providers/custom-responses.svg?url&no-inline"
import deeplxLogoDark from "@/assets/providers/deeplx-dark.svg?url&no-inline"
import deeplxLogoLight from "@/assets/providers/deeplx-light.svg?url&no-inline"
import ifapiLogoDark from "@/assets/providers/ifapi-dark.svg?url&no-inline"
import ifapiLogoLight from "@/assets/providers/ifapi-light.svg?url&no-inline"
import jalapenoCloudLogo from "@/assets/providers/jalapeno-cloud.png?url&no-inline"
import tensdaqLogoColor from "@/assets/providers/tensdaq-color.svg?url&no-inline"
import { env } from "@/env"
import { omit, pick } from "@/types/utils"
import { i18n } from "@/utils/i18n"
import { getLobeIconsCDNUrlFn } from "../logo"

/** Sent to the providers that require the app's details (see `getForcedProviderHeaders`). */
export const PROVIDER_ATTRIBUTION: ProviderAttribution = {
  websiteUrl: env.WXT_WEBSITE_URL,
}

const PROVIDER_LOGOS: Record<AllProviderTypes, (theme: Theme) => string> = {
  "microsoft-translate": getLobeIconsCDNUrlFn("microsoft-color"),
  "google-translate": getLobeIconsCDNUrlFn("google-color"),
  deeplx: (theme: Theme) => (theme === "light" ? deeplxLogoLight : deeplxLogoDark),
  deepl: (theme: Theme) => (theme === "light" ? deeplxLogoLight : deeplxLogoDark),
  jalapenocloud: () => jalapenoCloudLogo,
  ifapi: (theme: Theme) => (theme === "light" ? ifapiLogoLight : ifapiLogoDark),
  atlascloud: getLobeIconsCDNUrlFn("atlascloud"),
  "openai-compatible": () => customProviderLogo,
  "open-responses": () => customResponsesLogo,
  openrouter: getLobeIconsCDNUrlFn("openrouter"),
  minimax: getLobeIconsCDNUrlFn("minimax-color"),
  siliconflow: getLobeIconsCDNUrlFn("siliconcloud-color"),
  openai: getLobeIconsCDNUrlFn("openai"),
  azure: getLobeIconsCDNUrlFn("azure-color"),
  deepseek: getLobeIconsCDNUrlFn("deepseek-color"),
  google: getLobeIconsCDNUrlFn("gemini-color"),
  anthropic: getLobeIconsCDNUrlFn("claude-color"),
  xai: getLobeIconsCDNUrlFn("grok"),
  bedrock: getLobeIconsCDNUrlFn("bedrock-color"),
  groq: getLobeIconsCDNUrlFn("groq"),
  deepinfra: getLobeIconsCDNUrlFn("deepinfra-color"),
  mistral: getLobeIconsCDNUrlFn("mistral-color"),
  togetherai: getLobeIconsCDNUrlFn("together-color"),
  cohere: getLobeIconsCDNUrlFn("cohere-color"),
  fireworks: getLobeIconsCDNUrlFn("fireworks-color"),
  cerebras: getLobeIconsCDNUrlFn("cerebras-color"),
  replicate: getLobeIconsCDNUrlFn("replicate"),
  perplexity: getLobeIconsCDNUrlFn("perplexity-color"),
  tensdaq: () => tensdaqLogoColor,
  ollama: getLobeIconsCDNUrlFn("ollama"),
  volcengine: getLobeIconsCDNUrlFn("volcengine-color"),
  alibaba: getLobeIconsCDNUrlFn("bailian-color"),
  moonshotai: getLobeIconsCDNUrlFn("moonshot"),
  huggingface: getLobeIconsCDNUrlFn("huggingface-color"),
}

export type ProviderItem = ProviderInfo & { logo: (theme: Theme) => string }

export const PROVIDER_ITEMS = Object.fromEntries(
  Object.entries(PROVIDER_INFO).map(([type, info]) => [
    type,
    {
      ...info,
      // Jalapeno Cloud's sponsorship has ended; @read-frog/providers still marks it as a sponsor.
      sponsor: type === "jalapenocloud" ? undefined : info.sponsor,
      logo: PROVIDER_LOGOS[type as AllProviderTypes],
    },
  ]),
) as Record<AllProviderTypes, ProviderItem>

/** Resolve a provider's default description in the active interface language. */
export function getDefaultProviderDescription(providerType: APIProviderTypes): string | undefined {
  const descriptionKey = camelCase(providerType)
  const description = i18n.t(
    `options.apiProviders.providers.description.${descriptionKey}` as never,
  )
  return description || undefined
}

/**
 * The only API provider a fresh install starts with: IF API sponsors Read Frog. The others in
 * `DEFAULT_PROVIDER_CONFIG_LIST` stay there for the installs that already have them, which
 * config sync knows them by.
 */
const FRESH_INSTALL_API_PROVIDERS: ReadonlySet<APIProviderTypes> = new Set(["ifapi"])

/**
 * Build providers for a fresh config after i18n has initialized, so descriptions are
 * persisted in the same interface language as providers created from the options page.
 */
export function buildDefaultProviderConfigList(): ProvidersConfig {
  return structuredClone(DEFAULT_PROVIDER_CONFIG_LIST)
    .filter(
      (providerConfig) =>
        !isAPIProviderConfig(providerConfig) ||
        FRESH_INSTALL_API_PROVIDERS.has(providerConfig.provider),
    )
    .map((providerConfig) => {
      if (!isAPIProviderConfig(providerConfig)) {
        return providerConfig
      }

      const description = getDefaultProviderDescription(providerConfig.provider)
      return description ? { ...providerConfig, description } : providerConfig
    })
}

export const NON_API_TRANSLATE_PROVIDER_ITEMS = pick(PROVIDER_ITEMS, NON_API_TRANSLATE_PROVIDERS)

export const TRANSLATE_PROVIDER_ITEMS = pick(PROVIDER_ITEMS, TRANSLATE_PROVIDER_TYPES)

export const PURE_TRANSLATE_PROVIDER_ITEMS = pick(
  TRANSLATE_PROVIDER_ITEMS,
  PURE_TRANSLATE_PROVIDERS,
)

export const LLM_PROVIDER_ITEMS = omit(TRANSLATE_PROVIDER_ITEMS, PURE_TRANSLATE_PROVIDERS)

export const API_PROVIDER_ITEMS = pick(PROVIDER_ITEMS, API_PROVIDER_TYPES)

const PROVIDER_NAME_I18N_KEYS = {
  "openai-compatible": "options.apiProviders.providers.name.customChatComplete",
  "open-responses": "options.apiProviders.providers.name.customResponses",
} as const satisfies Record<CustomModelOnlyProviderTypes, string>

export function getProviderItemName(providerType: APIProviderTypes): string {
  if (!isCustomModelOnlyProvider(providerType)) {
    return PROVIDER_ITEMS[providerType].name
  }

  return i18n.t(PROVIDER_NAME_I18N_KEYS[providerType]) || PROVIDER_ITEMS[providerType].name
}
