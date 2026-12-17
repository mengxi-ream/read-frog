import type { HubActionRun } from "../atoms"
import { useAtomValue, useSetAtom } from "jotai"
import { SaveToNotebaseDialogHost } from "@/components/custom-action/save-to-notebase-dialog-host"
import { Icon } from "@/components/icon"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/base-ui/tabs"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { findSelectionToolbarAction } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { currentHubActionRunAtom, hubResultViewAtom, shownHubResultViewAtom } from "../atoms"
import { ActionResults } from "./action-results"
import { HubNoteSuggestion } from "./note-suggestion"
import { TranslationPanel } from "./translation-panel"

/**
 * The hub's results: the translations, and once an AI action has run on a selection, its
 * results under a tab of their own. Both stay mounted while the other shows, as cards that
 * mount anew send their request again.
 */
export function HubResults({
  compact = false,
  shown = true,
}: {
  compact?: boolean
  /** False while the side panel shows another tool in its place. */
  shown?: boolean
}) {
  const run = useAtomValue(currentHubActionRunAtom)
  const view = useAtomValue(shownHubResultViewAtom)
  const gapClassName = compact ? "space-y-3" : "space-y-4"

  return (
    <>
      <div className={gapClassName}>
        {run && <ResultTabs run={run} />}
        <div hidden={view !== "translation"} className={gapClassName}>
          <TranslationPanel className={gapClassName} />
          <HubNoteSuggestion shown={shown && view === "translation"} />
        </div>
        {run && (
          <div hidden={view !== "action"}>
            <ActionResults key={run.id} run={run} compact={compact} />
          </div>
        )}
      </div>
      {/* Save on the cards opens its dialogs here: the hub page and the side panel have no host of their own. */}
      <SaveToNotebaseDialogHost />
    </>
  )
}

function ResultTabs({ run }: { run: HubActionRun }) {
  const selectionToolbar = useAtomValue(configFieldsAtomMap.selectionToolbar)
  const view = useAtomValue(shownHubResultViewAtom)
  const setView = useSetAtom(hubResultViewAtom)
  const action = findSelectionToolbarAction(selectionToolbar, run.actionId)

  return (
    <Tabs
      value={view}
      onValueChange={(value) => setView(value === "action" ? "action" : "translation")}
    >
      <TabsList aria-label={i18n.t("translationHub.results")}>
        <TabsTrigger value="translation">{i18n.t("translationHub.translationTab")}</TabsTrigger>
        <TabsTrigger value="action">
          {action && <Icon icon={action.icon} className="size-4" />}
          {action?.name ?? run.actionId}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  )
}
