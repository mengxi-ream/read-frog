import type { ProviderSelectorOption } from "@/utils/providers/provider-display"
import { useAtomValue, useSetAtom } from "jotai"
import { useCallback, useMemo } from "react"
import { useBuiltInAiModels } from "@/components/llm-providers/use-built-in-ai-models"
import { useHostedAiProviderOptions } from "@/components/llm-providers/use-hosted-ai-provider-options"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { getSelectableProvidersForCapability } from "@/utils/providers/provider-registry"

/** The model Chat runs on, and the ones it can: Built-in AI's, then the user's own LLM providers. */
export function useChatProvider(): {
  providers: ProviderSelectorOption[]
  providerId: string
  setProviderId: (providerId: string) => void
} {
  const { providerId } = useAtomValue(configFieldsAtomMap.chat)
  const setChat = useSetAtom(configFieldsAtomMap.chat)
  const providersConfig = useAtomValue(configFieldsAtomMap.providersConfig)
  const { models } = useBuiltInAiModels()

  const selectable = useMemo(
    () => getSelectableProvidersForCapability("chat", providersConfig, models, [providerId]),
    [providersConfig, models, providerId],
  )
  const providers = useHostedAiProviderOptions("chat", selectable)

  const setProviderId = useCallback((id: string) => void setChat({ providerId: id }), [setChat])

  return { providers, providerId, setProviderId }
}
