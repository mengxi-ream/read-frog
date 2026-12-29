import type { HostedAiModel } from "@read-frog/providers"
import type { FocusEvent } from "react"
import type { HostedAiReasoning } from "@/utils/hosted-ai/types"
import { findHostedAiModel, getBuiltInAiModelId } from "@read-frog/providers"
import { IconChevronDown } from "@tabler/icons-react"
import { useAtomValue, useSetAtom } from "jotai"
import { useRef, useState } from "react"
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { configAtom, writeConfigAtom } from "@/utils/atoms/config"
import { getHostedAiReasoningChoice, getHostedAiReasoningForUse } from "@/utils/hosted-ai/reasoning"
import { i18n } from "@/utils/i18n"
import { isProviderSelectorOptionDisabled } from "@/utils/providers/provider-display"
import { cn } from "@/utils/styles/utils"

/**
 * Chat's model, and how hard a Built-in model thinks in Chat. The models are
 * the rows of every provider menu; under them, a Built-in model that takes more
 * than one level gets its level on a slider, and the button shows that level
 * as bars. A menu rather than the shared select, which holds one choice. The
 * user's own providers get no level: Chat offers them the model choice only.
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
  const level = useChatReasoning(model)
  const focusCheckedRow = useFocusCheckedRowOnKeyboardOpen()

  return (
    <DropdownMenu onOpenChange={focusCheckedRow.onOpenChange}>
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
        {model && level ? (
          <ReasoningBars model={model} level={level} />
        ) : (
          <IconChevronDown className="size-4 text-muted-foreground" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={6} className="w-auto min-w-56">
        {/* The rows sit in a list, so a click that opens the menu focuses the
            list, not the slider: the arrow keys then move through the models. */}
        <DropdownMenuList onFocus={focusCheckedRow.onListFocus}>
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
        {model && level && <ChatReasoningSlider model={model} level={level} />}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * A keyboard or screen-reader open focuses the first row (ArrowUp: the last),
 * where the select this menu replaced focused the checked one. Base UI's Menu
 * has no option for that, so the first focus of each open, when it lands on a
 * row, moves on to the checked row. A pointer open focuses the list itself and
 * is left alone; later focus follows the arrow keys and the pointer.
 */
function useFocusCheckedRowOnKeyboardOpen() {
  const handled = useRef(false)
  return {
    onOpenChange: (open: boolean) => {
      if (open) handled.current = false
    },
    onListFocus: (event: FocusEvent<HTMLDivElement>) => {
      if (handled.current) return
      handled.current = true
      if (event.target === event.currentTarget) return
      const checked = event.currentTarget.querySelector<HTMLElement>(
        '[role="menuitemradio"][aria-checked="true"]:not([data-disabled])',
      )
      if (checked && checked !== event.target) checked.focus()
    },
  }
}

/**
 * The level Chat runs a Built-in model at: the model's Chat level, the same
 * one the options page sets on the model's panel, so each model keeps its own.
 * Null for a model with one level, which has nothing to choose.
 */
function useChatReasoning(model: HostedAiModel | undefined): HostedAiReasoning | null {
  const { builtInAi } = useAtomValue(configAtom)
  if (!model || model.reasoning.levels.length < 2) {
    return null
  }
  const choice = getHostedAiReasoningChoice(builtInAi, model.id, "chat")
  return getHostedAiReasoningForUse(model, "chat", choice)
}

/**
 * The level on the closed button, in place of its chevron: one bar per level
 * above Off, filled up to the level. Up to four bars fit in the chevron's
 * width, so the level costs the model's name no room in a narrow panel.
 * Hovering the bars names the level; the button's accessible name says it too.
 */
function ReasoningBars({ model, level }: { model: HostedAiModel; level: HostedAiReasoning }) {
  const steps = model.reasoning.levels.filter((step) => step !== "none")
  const filled = level === "none" ? 0 : steps.indexOf(level) + 1
  const label = i18n.t("sidePanel.chat.reasoning", [getReasoningLevelLabel(level)])

  return (
    <>
      <Tooltip>
        <TooltipTrigger render={<span className="flex shrink-0 items-center" />}>
          <span
            aria-hidden
            data-slot="reasoning-bars"
            className="flex h-3.5 items-end gap-[1.5px] pb-px"
          >
            {steps.map((step, index) => (
              <span
                key={step}
                data-filled={index < filled || undefined}
                className="w-[2.5px] rounded-[1px] bg-muted-foreground/30 data-filled:bg-foreground/70"
                style={{ height: `${4 + index * 2.5}px` }}
              />
            ))}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">{label}</TooltipContent>
      </Tooltip>
      <span className="sr-only">{label}</span>
    </>
  )
}

/** The slider over the model's levels, from the least reasoning to the most. */
function ChatReasoningSlider({ model, level }: { model: HostedAiModel; level: HostedAiReasoning }) {
  const setConfig = useSetAtom(writeConfigAtom)
  // A drag shows the steps it passes; letting go writes the level.
  const [draft, setDraft] = useState<number | null>(null)
  const { levels } = model.reasoning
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
            value={draft ?? levels.indexOf(level)}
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
