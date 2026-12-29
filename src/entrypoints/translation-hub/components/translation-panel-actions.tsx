import { IconChevronsDown, IconChevronsUp } from "@tabler/icons-react"
import { useAtom, useAtomValue } from "jotai"
import { Button } from "@/components/ui/base-ui/button"
import { i18n } from "@/utils/i18n"
import {
  selectedProviderIdsAtom,
  shownHubResultViewAtom,
  translationCardExpandedStateAtom,
} from "../atoms"
import { useHubActionProviders } from "./action-results"

/**
 * Expands or collapses every card the results show: each selected provider's translation, or
 * each AI model's answer to an action, where the providers that only translate have no card.
 */
export function TranslationPanelActions() {
  const resultView = useAtomValue(shownHubResultViewAtom)
  const selectedProviderIds = useAtomValue(selectedProviderIdsAtom)
  const { actionProviders } = useHubActionProviders()
  const [expandedById, setExpandedById] = useAtom(translationCardExpandedStateAtom)
  const cardIds =
    resultView === "action" ? actionProviders.map((provider) => provider.id) : selectedProviderIds

  if (cardIds.length === 0) return null

  const expandedCount = cardIds.filter((id) => expandedById[id] ?? true).length
  const areAllExpanded = expandedCount === cardIds.length
  const areAllCollapsed = expandedCount === 0

  const setAllCardsExpanded = (expanded: boolean) => {
    setExpandedById((prev) => {
      const next = { ...prev }

      for (const id of cardIds) {
        next[id] = expanded
      }

      return next
    })
  }

  return (
    <div className="flex shrink-0 items-center gap-2">
      <Button
        variant="outline"
        size="icon"
        onClick={() => setAllCardsExpanded(true)}
        disabled={areAllExpanded}
        title={i18n.t("translationHub.expandAllCards")}
        aria-label={i18n.t("translationHub.expandAllCards")}
      >
        <IconChevronsDown className="size-3.5" />
      </Button>
      <Button
        variant="outline"
        size="icon"
        onClick={() => setAllCardsExpanded(false)}
        disabled={areAllCollapsed}
        title={i18n.t("translationHub.collapseAllCards")}
        aria-label={i18n.t("translationHub.collapseAllCards")}
      >
        <IconChevronsUp className="size-3.5" />
      </Button>
    </div>
  )
}
