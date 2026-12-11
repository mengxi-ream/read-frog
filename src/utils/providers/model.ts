import type { Config } from "@/types/config/config"
import { ProviderSetupError } from "@read-frog/providers"
import { getLanguageModelForConfig } from "@read-frog/providers/ai-sdk"
import { storage } from "#imports"
import { getLLMProvidersConfig, getProviderConfigById } from "../config/helpers"
import { CONFIG_STORAGE_KEY } from "../constants/config"
import { PROVIDER_ATTRIBUTION } from "../constants/providers"

export async function getModelById(providerId: string) {
  const config = await storage.getItem<Config>(`local:${CONFIG_STORAGE_KEY}`)
  if (!config) {
    throw new ProviderSetupError("Config not found")
  }

  const LLMProvidersConfig = getLLMProvidersConfig(config.providersConfig)
  const providerConfig = getProviderConfigById(LLMProvidersConfig, providerId)
  if (!providerConfig) {
    throw new ProviderSetupError(`Provider ${providerId} not found`)
  }

  return getLanguageModelForConfig(providerConfig, PROVIDER_ATTRIBUTION)
}
