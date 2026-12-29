import type { HubActionRun } from "../atoms"
import type { CustomActionRequest } from "@/components/custom-action/atoms"
import type { ResolvedProviderRef } from "@/utils/providers/provider-registry"
import { IconSparkles } from "@tabler/icons-react"
import { atom, useAtomValue, useSetAtom } from "jotai"
import { use, useMemo } from "react"
import {
  CustomActionPanel,
  useCustomActionPanel,
} from "@/components/custom-action/custom-action-panel"
import { useBuiltInAiModels } from "@/components/llm-providers/use-built-in-ai-models"
import { ReadAloudSourceContext } from "@/components/read-aloud-language/use-read-aloud-selection"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/base-ui/empty"
import { SelectionSourceContent } from "@/components/ui/selection-popover/selection-source-content"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { formatUiList, i18n } from "@/utils/i18n"
import { resolveProviderRefForCapability } from "@/utils/providers/provider-registry"
import { cn } from "@/utils/styles/utils"
import { createHubActionRequest, getHubActionReadAloudSource } from "../action-run"
import { selectedProviderIdsAtom, translationCardExpandedStateAtom } from "../atoms"
import { TranslationHubSurfaceContext } from "../surface"
import { HubCard, HubCardHeader } from "./hub-card"

/**
 * The hub's selected providers that run AI actions, each resolved for them, and the names of
 * the ones that only translate.
 */
export function useHubActionProviders() {
  const selectedIds = useAtomValue(selectedProviderIdsAtom)
  const providersConfig = useAtomValue(configFieldsAtomMap.providersConfig)
  const { models: builtInAiModels } = useBuiltInAiModels()
  return useMemo(() => {
    const actionProviders: ResolvedProviderRef[] = []
    const translatorNames: string[] = []
    for (const id of selectedIds) {
      const provider = resolveProviderRefForCapability(
        "customAction",
        providersConfig,
        id,
        builtInAiModels,
      )
      if (provider) {
        actionProviders.push(provider)
        continue
      }
      const translator = resolveProviderRefForCapability(
        "pageTranslation",
        providersConfig,
        id,
        builtInAiModels,
      )
      if (translator) translatorNames.push(translator.name)
    }
    return { actionProviders, translatorNames }
  }, [builtInAiModels, providersConfig, selectedIds])
}

/**
 * A run's results: the text it ran on once, then each AI model's answer, to compare. A
 * provider that only translates runs no AI action, and a line under the cards says so.
 */
export function ActionResults({ run, compact }: { run: HubActionRun; compact: boolean }) {
  const surface = use(TranslationHubSurfaceContext)
  const { actionProviders, translatorNames } = useHubActionProviders()
  const expandedById = useAtomValue(translationCardExpandedStateAtom)
  const setExpandedById = useSetAtom(translationCardExpandedStateAtom)
  const readAloudSource = useMemo(() => getHubActionReadAloudSource(run), [run])

  return (
    <div className={cn(compact ? "space-y-3" : "space-y-4")}>
      <div className="px-1">
        <ReadAloudSourceContext value={readAloudSource}>
          <SelectionSourceContent text={readAloudSource.text} speakSurface={surface} />
        </ReadAloudSourceContext>
      </div>
      {actionProviders.length === 0 ? (
        <Empty className="py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <IconSparkles className="size-6" />
            </EmptyMedia>
            <EmptyTitle>{i18n.t("translationHub.noAiModels")}</EmptyTitle>
            <EmptyDescription>{i18n.t("translationHub.noAiModelsDescription")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        actionProviders.map((provider) => (
          <ActionCard
            key={provider.id}
            run={run}
            provider={provider}
            isExpanded={expandedById[provider.id] ?? true}
            onExpandedChange={(expanded) => {
              setExpandedById((previous) => ({ ...previous, [provider.id]: expanded }))
            }}
          />
        ))
      )}
      {translatorNames.length > 0 && (
        <p className="px-1 text-xs text-muted-foreground">
          {i18n.t("translationHub.translationOnlyProviders", [formatUiList(translatorNames)])}
        </p>
      )}
    </div>
  )
}

/**
 * One model's answer. Each card has a request of its own, made from the same run, so
 * regenerating one card leaves the others as they are.
 */
function ActionCard({
  run,
  provider,
  isExpanded,
  onExpandedChange,
}: {
  run: HubActionRun
  provider: ResolvedProviderRef
  isExpanded: boolean
  onExpandedChange: (expanded: boolean) => void
}) {
  const surface = use(TranslationHubSurfaceContext)
  const requestAtom = useMemo(
    () => atom<CustomActionRequest | null>(createHubActionRequest(run, surface)),
    [run, surface],
  )
  return (
    <CustomActionPanel.Root requestAtom={requestAtom} providerId={provider.id}>
      <ActionCardFrame
        provider={provider}
        isExpanded={isExpanded}
        onExpandedChange={onExpandedChange}
      />
    </CustomActionPanel.Root>
  )
}

function ActionCardFrame({
  provider,
  isExpanded,
  onExpandedChange,
}: {
  provider: ResolvedProviderRef
  isExpanded: boolean
  onExpandedChange: (expanded: boolean) => void
}) {
  const { isRunning } = useCustomActionPanel()
  return (
    <HubCard>
      <HubCardHeader
        provider={provider}
        hasContent
        isExpanded={isExpanded}
        onExpandedChange={onExpandedChange}
        isPending={isRunning}
      />
      {isExpanded && (
        <>
          <CustomActionPanel.Content />
          <CustomActionPanel.Footer />
        </>
      )}
    </HubCard>
  )
}
