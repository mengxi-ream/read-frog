import type { HostedAiModel } from "@read-frog/providers"
import { findHostedAiModel, getBuiltInAiModelId } from "@read-frog/providers"
import { IconChevronDown } from "@tabler/icons-react"
import { useAtomValue, useSetAtom } from "jotai"
import { useState } from "react"
import {
  getProviderSelectorGroups,
  ProviderOptionContent,
  ProviderSelection,
} from "@/components/llm-providers/provider-selector"
import { getReasoningLevelLabel } from "@/components/llm-providers/reasoning-level-label"
import { useBuiltInAiModels } from "@/components/llm-providers/use-built-in-ai-models"
import { useFeatureProvider } from "@/components/llm-providers/use-feature-providers"
import { useTheme } from "@/components/providers/theme-provider"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuList,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/base-ui/dropdown-menu"
import { SliderComfortable } from "@/components/ui/base-ui/slider"
import { configAtom, writeConfigAtom } from "@/utils/atoms/config"
import { getHostedAiReasoningChoice, getHostedAiReasoningForUse } from "@/utils/hosted-ai/reasoning"
import { i18n } from "@/utils/i18n"
import { isProviderSelectorOptionDisabled } from "@/utils/providers/provider-display"
import { cn } from "@/utils/styles/utils"

/**
 * Chat's model, and how hard a Built-in model thinks in Chat. The models are
 * the rows of every provider menu; under them, a Built-in model that takes more
 * than one level gets its level on a slider. A menu rather than the shared
 * select, which holds one choice. The user's own providers get no level: Chat
 * offers them the model choice only.
 */
export function ChatModelMenu() {
  const { theme } = useTheme()
  const { providers, providerId, setProviderId } = useFeatureProvider("chat")
  const { models } = useBuiltInAiModels()
  const current = providers.find((provider) => provider.id === providerId)
  // As in ProviderSelector: a stored choice no option matches asks for a new one.
  const needsReselect = providerId !== "" && current === undefined
  const groups = getProviderSelectorGroups(providers)
  const modelId = getBuiltInAiModelId(providerId)
  const model = modelId ? findHostedAiModel(models, modelId) : undefined

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={providers.length === 0}
        // Drawn like the select it replaced. Its logo starts 9px after the "+".
        className={cn(
          "-ml-0.5 flex h-7 w-auto max-w-full min-w-0 shrink items-center gap-1.5 rounded-[min(var(--radius-md),10px)] border border-transparent py-2 pr-2 pl-1.5 text-sm leading-normal whitespace-nowrap transition-colors outline-none select-none hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
          !current && !needsReselect && "text-muted-foreground",
        )}
      >
        <ProviderSelection
          provider={current}
          providers={providers}
          placeholder={i18n.t("sidePanel.chat.model")}
          needsReselect={needsReselect}
          theme={theme}
          nameClassName="leading-normal"
        />
        <IconChevronDown className="size-4 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={6} className="w-auto min-w-56">
        {/* The rows sit in a list, so a click that opens the menu focuses the
            list, not the slider: the arrow keys then move through the models. */}
        <DropdownMenuList>
          <DropdownMenuRadioGroup
            value={providerId}
            onValueChange={(id: string) => setProviderId(id)}
          >
            {groups.map((group) => (
              <DropdownMenuGroup key={group.labelKey}>
                {groups.length > 1 && (
                  <DropdownMenuLabel className="font-normal">
                    {i18n.t(group.labelKey)}
                  </DropdownMenuLabel>
                )}
                {group.providers.map((provider) => (
                  <DropdownMenuRadioItem
                    key={provider.id}
                    value={provider.id}
                    closeOnClick
                    disabled={isProviderSelectorOptionDisabled(provider)}
                  >
                    <ProviderOptionContent
                      provider={provider}
                      providers={providers}
                      theme={theme}
                    />
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuGroup>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuList>
        {model && <ChatReasoningSlider model={model} />}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The model's level for Chat, the same one the options page sets on the
 * model's panel, so each model keeps its own. The steps are the levels the
 * model takes, from the least reasoning to the most. A model with one level
 * has nothing to choose.
 */
function ChatReasoningSlider({ model }: { model: HostedAiModel }) {
  const choice = getHostedAiReasoningChoice(useAtomValue(configAtom).builtInAi, model.id, "chat")
  const setConfig = useSetAtom(writeConfigAtom)
  // A drag shows the steps it passes; letting go writes the level.
  const [draft, setDraft] = useState<number | null>(null)
  const { levels } = model.reasoning

  if (levels.length < 2) {
    return null
  }

  const level = getHostedAiReasoningForUse(model, "chat", choice)
  const title = i18n.t("sidePanel.chat.reasoning", [model.name])

  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel className="font-normal">{title}</DropdownMenuLabel>
        <div className="px-1.5 pt-1 pb-1.5">
          <SliderComfortable
            variant="pips"
            aria-label={title}
            min={0}
            max={levels.length - 1}
            step={1}
            value={draft ?? (level ? levels.indexOf(level) : 0)}
            onChange={setDraft}
            onCommit={(step) => {
              setDraft(null)
              const picked = levels[step]
              if (!picked) return
              void setConfig({
                builtInAi: { models: { [model.id]: { reasoning: { chat: picked } } } },
              })
            }}
            formatValue={(step) => {
              const stepLevel = levels[step]
              return stepLevel ? getReasoningLevelLabel(stepLevel) : ""
            }}
          />
        </div>
      </DropdownMenuGroup>
    </>
  )
}
