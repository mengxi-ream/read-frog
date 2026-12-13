import { IconSettings } from "@tabler/icons-react"
import { ConfigSyncNotices, ConfigSyncOnOpen } from "@/components/config-sync/config-sync-notices"
import { UserAccountMenuPopup } from "@/components/user-account-menu"
import { useFeatureOn } from "@/hooks/use-feature-on"
import { i18n } from "@/utils/i18n"
import { openOptionsPage } from "@/utils/navigation"
import { version } from "../../../package.json"
import { AISmartContext } from "./components/ai-smart-context"
import { AlwaysTranslate } from "./components/always-translate"
import { DifficultWordsButton } from "./components/difficult-words-button"
import LanguageOptionsSelector from "./components/language-options-selector"
import { MoreMenu } from "./components/more-menu"
import Hotkey from "./components/node-translation-hotkey-selector"
import ProvidersField from "./components/providers-field"
import { SimpleModeButton } from "./components/simple-mode-button"
import { SiteControlToggle } from "./components/site-control-toggle"
import { StoreReviewPrompt } from "./components/store-review-prompt"
import TranslateButton from "./components/translate-button"
import TranslatePromptSelector from "./components/translate-prompt-selector"
import { TranslationHubButton } from "./components/translation-hub-button"
import TranslationModeSelector from "./components/translation-mode-selector"
import { UsageRing } from "./components/usage-ring"

function App() {
  const pageTranslationOn = useFeatureOn("pageTranslation")
  const translationHubOn = useFeatureOn("translationHub")

  return (
    <>
      <div className="relative">
        <div className="flex flex-col gap-4 bg-background px-6 pt-5 pb-4">
          {/* gap-2 + a non-shrinking icon rail is what bounds the account menu:
              whatever is left of the 320px popup is its width, and a long display
              name ellipses inside that instead of pushing the icons off. */}
          <div className="flex items-center justify-between gap-2">
            <UserAccountMenuPopup />
            <div className="flex shrink-0 items-center gap-1">
              {translationHubOn && <TranslationHubButton />}
              <UsageRing />
              <SimpleModeButton />
            </div>
          </div>
          <ConfigSyncOnOpen />
          <ConfigSyncNotices />
          <LanguageOptionsSelector />
          <ProvidersField />
          {pageTranslationOn && <TranslatePromptSelector />}
          {/* Difficult words is not part of page translation: its button stays when simple
              mode turns page translation off, and the row goes when it has nothing in it. */}
          <div className="flex w-full items-center gap-2 empty:hidden">
            {pageTranslationOn && (
              <>
                <TranslationModeSelector />
                <TranslateButton className="min-w-0 flex-1" />
              </>
            )}
            <DifficultWordsButton />
          </div>
          <SiteControlToggle />
          {pageTranslationOn && (
            <>
              <AlwaysTranslate />
              <Hotkey />
              <AISmartContext />
            </>
          )}
        </div>
        {/* Out of flow on purpose: the card appears on its own schedule, and letting it
            grow the popup would shift every control out from under the user's cursor. */}
        <StoreReviewPrompt />
      </div>
      <div className="flex items-center justify-between bg-neutral-200 px-2 py-1 dark:bg-neutral-800">
        <button
          type="button"
          className="flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 hover:bg-neutral-300 dark:hover:bg-neutral-700"
          onClick={() => {
            void openOptionsPage()
          }}
        >
          <IconSettings className="size-4" />
          <span className="text-[13px] font-medium">{i18n.t("popup.options")}</span>
        </button>
        <span className="text-sm text-neutral-500 dark:text-neutral-400">{version}</span>
        <MoreMenu />
      </div>
    </>
  )
}

export default App
