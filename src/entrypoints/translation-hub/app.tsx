import { useAtomValue } from "jotai"
import { SaveToNotebaseDialogHost } from "@/components/custom-action/save-to-notebase-dialog-host"
import { PageLayout } from "@/components/page-layout"
import { ReviewDueLink } from "@/components/ui/selection-popover/review-due-tab"
import { i18n } from "@/utils/i18n"
import { shownHubResultViewAtom } from "./atoms"
import { HubResults } from "./components/hub-results"
import { LanguageControlPanel } from "./components/language-control-panel"
import { PromptSelector } from "./components/prompt-selector"
import { TextInput } from "./components/text-input"
import { TranslationPanelActions } from "./components/translation-panel-actions"
import {
  AiModelDropdown,
  TranslationServiceDropdown,
} from "./components/translation-service-dropdown"

export default function App() {
  const resultView = useAtomValue(shownHubResultViewAtom)
  return (
    <div className="min-h-screen">
      <PageLayout
        title={i18n.t("translationHub.title")}
        actions={
          <ReviewDueLink source="extension_translation_hub" className="rounded-md text-sm" />
        }
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Row 1: Controls */}
          <div className="order-1">
            <LanguageControlPanel />
          </div>
          <div className="order-3 flex justify-end lg:order-2 lg:h-full lg:items-end">
            <div className="flex max-w-full min-w-0 items-center gap-2">
              {/* The translation prompt has nothing to do with an AI action's answer. */}
              {resultView === "action" ? (
                <AiModelDropdown />
              ) : (
                <>
                  <PromptSelector />
                  <TranslationServiceDropdown />
                </>
              )}
              <TranslationPanelActions />
            </div>
          </div>

          {/* Row 2: Content */}
          <div className="order-2 lg:order-3">
            <TextInput />
          </div>
          <div className="order-4">
            <HubResults />
          </div>
        </div>
      </PageLayout>
      {/* Save on the cards opens its dialogs here. */}
      <SaveToNotebaseDialogHost />
    </div>
  )
}
