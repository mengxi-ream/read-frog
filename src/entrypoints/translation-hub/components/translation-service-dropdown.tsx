import { IconSettings } from "@tabler/icons-react"
import { useAtom, useAtomValue } from "jotai"
import { browser } from "#imports"
import { ProviderOptionContent } from "@/components/llm-providers/provider-selector"
import { useBuiltInAiModels } from "@/components/llm-providers/use-built-in-ai-models"
import { useHostedAiProviderOptions } from "@/components/llm-providers/use-hosted-ai-provider-options"
import ProviderIcon from "@/components/provider-icon"
import { useTheme } from "@/components/providers/theme-provider"
import { Button } from "@/components/ui/base-ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/base-ui/select"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import {
  filterEnabledProvidersConfig,
  getLLMProvidersConfig,
  getNonAPIProvidersConfig,
  getPureAPIProvidersConfig,
  getTranslateProvidersConfig,
} from "@/utils/config/helpers"
import { PROVIDER_ITEMS } from "@/utils/constants/providers"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { getProviderLogo, isSystemProviderSelectorItem } from "@/utils/providers/provider-display"
import { getSelectableProvidersForCapability } from "@/utils/providers/provider-registry"
import { cn } from "@/utils/styles/utils"
import { isAvailableHubProviderId, selectedProviderIdsAtom } from "../atoms"

const log = createLogger("translation-hub/translation-service-dropdown")

/** The hub's services picker, with a button beside it that opens the provider settings. */
export function TranslationServiceDropdown() {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <TranslationServiceSelect className="w-52" />
      <ProviderSettingsButton />
    </div>
  )
}

/** The AI action results' picker of models, with the same button beside it. */
export function AiModelDropdown() {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <AiModelSelect className="w-52" />
      <ProviderSettingsButton />
    </div>
  )
}

function ProviderSettingsButton() {
  const handleConfigureAPI = async () => {
    try {
      await browser.tabs.create({
        url: browser.runtime.getURL("/options.html#/api-providers"),
      })
    } catch (error) {
      log.error("Failed to open the API provider settings", { error })
    }
  }

  return (
    <Button
      variant="outline"
      size="icon"
      className="shrink-0"
      onClick={handleConfigureAPI}
      title={i18n.t("translateService.configureAPI")}
    >
      <IconSettings />
    </Button>
  )
}

/**
 * Picks the models an AI action runs on: the hub's services that can run one. The list is
 * the one the hub translates with, so a model added here translates too.
 */
export function AiModelSelect({ className }: { className?: string }) {
  const { theme } = useTheme()
  const [selectedIds, setSelectedIds] = useAtom(selectedProviderIdsAtom)
  const { models: builtInAiModels } = useBuiltInAiModels()
  const providersConfig = useAtomValue(configFieldsAtomMap.providersConfig)
  const selectableProviders = getSelectableProvidersForCapability(
    "customAction",
    providersConfig,
    builtInAiModels,
    selectedIds,
  ).filter((provider) => isAvailableHubProviderId({ providersConfig }, provider.id))
  const providerOptions = useHostedAiProviderOptions("customAction", selectableProviders)
  const builtInProviders = providerOptions.filter(isSystemProviderSelectorItem)
  const llmProviders = providerOptions.filter((provider) => !isSystemProviderSelectorItem(provider))
  const modelIds = new Set(providerOptions.map((provider) => provider.id))
  const selectedModelIds = selectedIds.filter((id) => modelIds.has(id))

  // The translators keep their places; a model added goes last, as in the services picker.
  const handleValueChange = (nextModelIds: string[]) => {
    const kept = selectedIds.filter((id) => !modelIds.has(id) || nextModelIds.includes(id))
    void setSelectedIds([...kept, ...nextModelIds.filter((id) => !kept.includes(id))])
  }

  return (
    <Select multiple value={selectedModelIds} onValueChange={handleValueChange}>
      <SelectTrigger className={cn("min-w-0", className)}>
        <SelectValue className="min-w-0" placeholder={i18n.t("translationHub.selectAiModels")}>
          {selectedModelIds.length > 0 ? (
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate">{i18n.t("translationHub.aiModels")}</span>
              <span className="shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-xs text-primary-foreground">
                {selectedModelIds.length}
              </span>
            </div>
          ) : (
            <span className="text-muted-foreground">{i18n.t("translationHub.selectAiModels")}</span>
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {builtInProviders.length > 0 && (
          <SelectGroup>
            <SelectLabel>{i18n.t("translateService.builtInModels")}</SelectLabel>
            {builtInProviders.map((provider) => (
              <SelectItem key={provider.id} value={provider.id} disabled={provider.disabled}>
                <ProviderOptionContent
                  provider={provider}
                  providers={builtInProviders}
                  theme={theme}
                />
              </SelectItem>
            ))}
          </SelectGroup>
        )}
        {llmProviders.length > 0 && (
          <SelectGroup>
            <SelectLabel>{i18n.t("translateService.llmModels")}</SelectLabel>
            {llmProviders.map((provider) => (
              <SelectItem key={provider.id} value={provider.id}>
                <ProviderIcon
                  logo={getProviderLogo(provider, theme)}
                  name={provider.name}
                  size="sm"
                />
              </SelectItem>
            ))}
          </SelectGroup>
        )}
      </SelectContent>
    </Select>
  )
}

/**
 * Picks which services the hub translates with. `className` goes to the trigger, the select's
 * only box.
 */
export function TranslationServiceSelect({ className }: { className?: string }) {
  const { theme } = useTheme()
  const [selectedIds, setSelectedIds] = useAtom(selectedProviderIdsAtom)
  const { models: builtInAiModels } = useBuiltInAiModels()
  const providersConfig = useAtomValue(configFieldsAtomMap.providersConfig)
  const translateProviders = getTranslateProvidersConfig(providersConfig)
  const filteredProvidersConfig = filterEnabledProvidersConfig(translateProviders)

  const llmProviders = getLLMProvidersConfig(filteredProvidersConfig)
  const nonAPIProviders = getNonAPIProvidersConfig(filteredProvidersConfig)
  const pureAPIProviders = getPureAPIProvidersConfig(filteredProvidersConfig)
  const selectableProviders = getSelectableProvidersForCapability(
    "pageTranslation",
    providersConfig,
    builtInAiModels,
    selectedIds,
  )
  const providerOptions = useHostedAiProviderOptions("pageTranslation", selectableProviders)
  const builtInProviders = providerOptions.filter(isSystemProviderSelectorItem)

  return (
    <Select multiple value={selectedIds} onValueChange={setSelectedIds}>
      <SelectTrigger className={cn("min-w-0", className)}>
        <SelectValue className="min-w-0" placeholder={i18n.t("translateService.selectServices")}>
          {selectedIds.length > 0 ? (
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate">{i18n.t("translateService.translationProviders")}</span>
              <span className="shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-xs text-primary-foreground">
                {selectedIds.length}
              </span>
            </div>
          ) : (
            <span className="text-muted-foreground">
              {i18n.t("translateService.selectServices")}
            </span>
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {builtInProviders.length > 0 && (
          <SelectGroup>
            <SelectLabel>{i18n.t("translateService.builtInModels")}</SelectLabel>
            {builtInProviders.map((provider) => (
              <SelectItem key={provider.id} value={provider.id} disabled={provider.disabled}>
                <ProviderOptionContent
                  provider={provider}
                  providers={builtInProviders}
                  theme={theme}
                />
              </SelectItem>
            ))}
          </SelectGroup>
        )}
        {(nonAPIProviders.length > 0 || pureAPIProviders.length > 0) && (
          <SelectGroup>
            <SelectLabel>{i18n.t("translateService.normalTranslator")}</SelectLabel>
            {nonAPIProviders.map(({ id, name, provider }) => (
              <SelectItem key={id} value={id}>
                <ProviderIcon logo={PROVIDER_ITEMS[provider].logo(theme)} name={name} size="sm" />
              </SelectItem>
            ))}
            {pureAPIProviders.map(({ id, name, provider }) => (
              <SelectItem key={id} value={id}>
                <ProviderIcon logo={PROVIDER_ITEMS[provider].logo(theme)} name={name} size="sm" />
              </SelectItem>
            ))}
          </SelectGroup>
        )}
        {llmProviders.length > 0 && (
          <SelectGroup>
            <SelectLabel>{i18n.t("translateService.llmModels")}</SelectLabel>
            {llmProviders.map(({ id, name, provider }) => (
              <SelectItem key={id} value={id}>
                <ProviderIcon logo={PROVIDER_ITEMS[provider].logo(theme)} name={name} size="sm" />
              </SelectItem>
            ))}
          </SelectGroup>
        )}
      </SelectContent>
    </Select>
  )
}
