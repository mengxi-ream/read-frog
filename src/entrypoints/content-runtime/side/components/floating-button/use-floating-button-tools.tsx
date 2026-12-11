import type { ComponentType } from "react"
import type { FloatingButtonToolId } from "@/types/config/floating-button"
import type { BrowserShortcut } from "@/utils/side-panel-shortcuts"
import { IconHighlight, IconLayoutSidebarRight } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { TranslateIcon } from "@/components/icons/translate-icon"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { configAtom } from "@/utils/atoms/config"
import {
  difficultWordsTab,
  useDifficultWordsAccess,
  useDifficultWordsTabState,
} from "@/utils/difficult-words/tab-state"
import { getFloatingButtonTools } from "@/utils/floating-button-tools"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { getBrowserShortcutParts } from "@/utils/side-panel-shortcuts"
import { enablePageTranslationAtom } from "../../atoms"

export interface FloatingButtonToolView {
  id: FloatingButtonToolId
  pinned: boolean
  /** Its row in the Toolkit panel. */
  name: string
  /** Its button above the frog: what a click does now. */
  label: string
  /** Keys that do the same, as key caps shown after the label. */
  shortcutParts?: string[]
  Icon: ComponentType<{ className?: string }>
  /** Switched on in this tab, which its button marks with a check. */
  on: boolean
  run: () => void
}

/** The floating button's tools as they show on this page, top to bottom. */
export function useFloatingButtonTools({
  toggleSidePanel,
  sidePanelShortcut,
}: {
  toggleSidePanel: () => void
  sidePanelShortcut?: BrowserShortcut
}): FloatingButtonToolView[] {
  const config = useAtomValue(configAtom)
  const translationState = useAtomValue(enablePageTranslationAtom)
  // Asked when the floating button mounts, not when it expands: the answer adds
  // a button above the frog, which must not move under the pointer.
  const difficultWordsAccess = useDifficultWordsAccess(config.difficultWords.enabled)
  const difficultWords = useDifficultWordsTabState()

  return getFloatingButtonTools(config).flatMap((tool): FloatingButtonToolView[] => {
    if (tool.id === "sidePanel") {
      return [
        {
          ...tool,
          name: i18n.t("options.floatingButton.toolkit.tools.sidePanel"),
          label: i18n.t("options.floatingButton.tooltips.toggleSidePanel"),
          shortcutParts: getBrowserShortcutParts(sidePanelShortcut),
          Icon: IconLayoutSidebarRight,
          on: false,
          run: toggleSidePanel,
        },
      ]
    }
    if (tool.id === "difficultWords") {
      // On, it can always be switched off, whatever became of the account.
      if (
        !difficultWords.enabled &&
        difficultWordsAccess.data !== "allowed" &&
        difficultWordsAccess.data !== "unknown"
      ) {
        return []
      }
      return [
        {
          ...tool,
          name: i18n.t("options.floatingButton.toolkit.tools.difficultWords"),
          label: difficultWords.enabled
            ? i18n.t("difficultWords.clearCount", [String(difficultWords.count)])
            : i18n.t("difficultWords.scanTooltip"),
          Icon: IconHighlight,
          on: difficultWords.enabled,
          run: () => {
            difficultWordsTab.setEnabled(!difficultWords.enabled, ANALYTICS_SURFACE.FLOATING_BUTTON)
          },
        },
      ]
    }
    return [
      {
        ...tool,
        name: i18n.t("options.floatingButton.toolkit.tools.translate"),
        label: i18n.t("options.floatingButton.tooltips.togglePageTranslation"),
        Icon: TranslateIcon,
        on: translationState.enabled,
        run: () => {
          void sendMessage("tryToSetEnablePageTranslationOnContentScript", {
            enabled: !translationState.enabled,
          })
        },
      },
    ]
  })
}
