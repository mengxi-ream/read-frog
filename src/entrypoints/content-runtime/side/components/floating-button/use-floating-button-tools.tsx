import type { ComponentType } from "react"
import type { FloatingButtonToolId } from "@/types/config/floating-button"
import { IconHighlight, IconLayoutSidebarRight, IconPhoto } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { useSyncExternalStore } from "react"
import { TranslateIcon } from "@/components/icons/translate-icon"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { configAtom } from "@/utils/atoms/config"
import { getSidePanelShortcuts } from "@/utils/constants/side-panel-shortcuts"
import {
  difficultWordsTab,
  useDifficultWordsSignedIn,
  useDifficultWordsTabState,
} from "@/utils/difficult-words/tab-state"
import { getFloatingButtonTools, isToolUsefulOn } from "@/utils/floating-button-tools"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { formatHotkeyParts } from "@/utils/os"
import { isShortcutEmpty } from "@/utils/shortcut"
import { enablePageTranslationAtom } from "../../atoms"
import { getPictureGate } from "../../image-translation/gate"
import { useMangaSwitch } from "../../manga/ui/use-manga"

interface ToolView {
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

export interface FloatingButtonToolView extends ToolView {
  /** Whether its button may show on this page: one that is on always may, to be switched off. */
  comesOut: boolean
}

/** The floating button's tools as they show on this page, top to bottom. */
export function useFloatingButtonTools(options: {
  toggleSidePanel: () => void
}): FloatingButtonToolView[] {
  const content = useMangaSwitch("available") ? "manga" : "text"
  return useToolViews(options).map((tool) => ({
    ...tool,
    comesOut: tool.on || isToolUsefulOn(tool.id, content),
  }))
}

function useToolViews({ toggleSidePanel }: { toggleSidePanel: () => void }): ToolView[] {
  const config = useAtomValue(configAtom)
  const sidePanelShortcut = getSidePanelShortcuts(config.sidePanel).panel
  const translationState = useAtomValue(enablePageTranslationAtom)
  // Asked when the floating button mounts, not when it expands: the answer adds
  // a button above the frog, which must not move under the pointer.
  const signedIn = useDifficultWordsSignedIn(config.difficultWords.enabled)
  const difficultWords = useDifficultWordsTabState()
  const pictures = getPictureGate()
  const picturesOn = useSyncExternalStore(pictures.subscribe, pictures.getIsOn, pictures.getIsOn)

  return getFloatingButtonTools(config).flatMap((tool): ToolView[] => {
    if (tool.id === "sidePanel") {
      return [
        {
          ...tool,
          name: i18n.t("options.floatingButton.toolkit.tools.sidePanel"),
          label: i18n.t("options.floatingButton.tooltips.toggleSidePanel"),
          shortcutParts: isShortcutEmpty(sidePanelShortcut)
            ? []
            : formatHotkeyParts(sidePanelShortcut),
          Icon: IconLayoutSidebarRight,
          on: false,
          run: toggleSidePanel,
        },
      ]
    }
    if (tool.id === "difficultWords") {
      // On, it can always be switched off, whatever became of the account.
      if (!difficultWords.enabled && signedIn.data !== true) return []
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
    if (tool.id === "imageTranslation") {
      if (!picturesOn) return []
      const name = i18n.t("options.floatingButton.toolkit.tools.imageTranslation")
      return [
        {
          ...tool,
          name,
          label: name,
          Icon: IconPhoto,
          on: false,
          run: () => void pictures.startPicking(ANALYTICS_SURFACE.FLOATING_BUTTON),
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
