import { IconArrowsDiagonal } from "@tabler/icons-react"
import { useAtom, useAtomValue, useSetAtom } from "jotai"
import { useEffect, useEffectEvent, useId } from "react"
import { browser } from "#imports"
import { Button } from "@/components/ui/base-ui/button"
import { ScrollArea } from "@/components/ui/base-ui/scroll-area"
import { Switch } from "@/components/ui/base-ui/switch"
import { inputTextAtom, shownHubResultViewAtom } from "@/entrypoints/translation-hub/atoms"
import { HubResults } from "@/entrypoints/translation-hub/components/hub-results"
import { PromptSelector } from "@/entrypoints/translation-hub/components/prompt-selector"
import { TextInput } from "@/entrypoints/translation-hub/components/text-input"
import {
  AiModelSelect,
  TranslationServiceSelect,
} from "@/entrypoints/translation-hub/components/translation-service-dropdown"
import { TranslationHubSurfaceContext } from "@/entrypoints/translation-hub/surface"
import { useRequestTranslation } from "@/entrypoints/translation-hub/use-request-translation"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { TRANSLATION_HUB_PAGE_PATH } from "@/utils/constants/translation-hub"
import { i18n } from "@/utils/i18n"
import { onMessage } from "@/utils/message"
import { openInNewTab } from "@/utils/navigation"
import { cn } from "@/utils/styles/utils"
import { SidePanelToolHeader } from "../components/tool-header"
import { followSelectionAtom, shouldFollowSelection } from "./follow-selection"
import { LanguageRow } from "./language-row"

/**
 * The Translation Hub in the panel: the same languages, services, prompt and cards as the hub
 * page, which share its settings, laid out in one column. The column stops at 640 px, so a
 * panel dragged wide keeps readable lines.
 *
 * While another tool shows, simple mode turns the Translation Hub off, or the panel is too
 * narrow for its tools, it stays mounted but hidden (`shown` false) and doesn't follow the
 * page. Its cards keep their results, where new cards would send the last text to every
 * service again.
 */
export function TranslateTool({ windowId, shown }: { windowId: number | null; shown: boolean }) {
  const [followSelection, setFollowSelection] = useAtom(followSelectionAtom)
  const setInputText = useSetAtom(inputTextAtom)
  const resultView = useAtomValue(shownHubResultViewAtom)
  const requestTranslation = useRequestTranslation()
  const followLabelId = useId()

  const handlePageSelection = useEffectEvent((text: string, senderWindowId: number | undefined) => {
    if (
      !shouldFollowSelection({ shown, followSelection, panelWindowId: windowId, senderWindowId })
    ) {
      return
    }
    setInputText(text)
    requestTranslation(text)
  })

  useEffect(
    () =>
      onMessage("sidePanelSelectionChanged", (message) => {
        handlePageSelection(message.data.text, message.sender.tab?.windowId)
      }),
    [],
  )

  return (
    <TranslationHubSurfaceContext value={ANALYTICS_SURFACE.SIDE_PANEL}>
      <div className={cn("min-h-0 flex-1 flex-col", shown ? "flex" : "hidden")}>
        <div className="mx-auto w-full max-w-[640px]">
          <SidePanelToolHeader
            title={i18n.t("sidePanel.tools.translate")}
            actions={
              <Button
                variant="ghost-secondary"
                size="icon"
                onClick={() => void openInNewTab(browser.runtime.getURL(TRANSLATION_HUB_PAGE_PATH))}
                title={i18n.t("sidePanel.openFullPage")}
                aria-label={i18n.t("sidePanel.openFullPage")}
              >
                <IconArrowsDiagonal className="size-4" />
              </Button>
            }
          />
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3 px-4 pb-4">
            <LanguageRow />
            <TextInput textareaClassName="h-auto min-h-24 max-h-60 px-3 pt-2.5 text-base! leading-relaxed" />
            {/* Default-size controls: in a column every box shares one corner radius, and these
                are the size our components draw at that radius. */}
            <div className="flex min-w-0 items-center gap-2">
              {resultView === "action" ? (
                <AiModelSelect className="w-auto flex-1" />
              ) : (
                <>
                  <TranslationServiceSelect className="w-auto flex-1" />
                  <PromptSelector className="w-auto flex-1" />
                </>
              )}
            </div>
            <div className="flex items-center justify-between gap-2">
              <span id={followLabelId} className="text-[13px]">
                {i18n.t("sidePanel.followSelection")}
              </span>
              <Switch
                aria-labelledby={followLabelId}
                checked={followSelection}
                onCheckedChange={(checked) => void setFollowSelection(checked)}
              />
            </div>
            <div className="mt-1">
              <HubResults compact shown={shown} />
            </div>
          </div>
        </ScrollArea>
      </div>
    </TranslationHubSurfaceContext>
  )
}
