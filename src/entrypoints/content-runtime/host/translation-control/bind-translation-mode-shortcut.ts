import type { HotkeyChord } from "@tanstack/hotkeys"
import type { TranslationMode } from "@/types/config/translate"
import { HotkeyManager } from "@tanstack/hotkeys"
import { toastManager } from "@/components/ui/base-ui/toast"
import { trackTranslationModeChanged } from "@/utils/analytics"
import { getLocalConfig, setLocalConfig } from "@/utils/config/storage"
import { isFeatureOn } from "@/utils/features"
import { i18n } from "@/utils/i18n"
import { getTranslationOnlyBlockedReason } from "@/utils/providers/translation-only-gate"
import { isShortcutEmpty, isValidShortcut } from "@/utils/shortcut"

const NEXT_MODE: Record<TranslationMode, TranslationMode> = {
  bilingual: "translationOnly",
  translationOnly: "bilingual",
}

/**
 * Switches page translation between its two modes. Like the page translation shortcut, it is
 * not bound while simple mode has page translation switched off, and does nothing once it is.
 */
export async function bindTranslationModeShortcutKey() {
  const config = await getLocalConfig()
  if (
    !config ||
    !isFeatureOn(config, "pageTranslation") ||
    isShortcutEmpty(config.pageTranslation.modeShortcut)
  ) {
    return () => {}
  }

  const shortcut = config.pageTranslation.modeShortcut
  if (!isValidShortcut(shortcut)) {
    return () => {}
  }

  const registration = HotkeyManager.getInstance().register(
    shortcut as HotkeyChord,
    async () => {
      const currentConfig = await getLocalConfig()
      if (!currentConfig || !isFeatureOn(currentConfig, "pageTranslation")) return

      const currentMode = currentConfig.pageTranslation.mode
      const nextMode = NEXT_MODE[currentMode]

      // Entering translationOnly is blocked while the page-translate provider
      // has no markup support (translation-only-gate.ts) — keep the mode and
      // surface the reason instead.
      const blockedReason =
        nextMode === "translationOnly" ? getTranslationOnlyBlockedReason(currentConfig) : null
      if (blockedReason !== null) {
        toastManager.add({ type: "info", title: blockedReason })
        return
      }

      await setLocalConfig({
        ...currentConfig,
        pageTranslation: {
          ...currentConfig.pageTranslation,
          mode: nextMode,
        },
      })
      void trackTranslationModeChanged({ translation_mode: nextMode, surface: "shortcut" })

      const modeName = i18n.t(`options.translation.preference.translationMode.mode.${nextMode}`)
      toastManager.add({
        type: "info",
        title: i18n.t("options.translation.preference.translationMode.switched", [modeName]),
      })
    },
    {
      ignoreInputs: true,
      preventDefault: true,
      stopPropagation: true,
    },
  )

  return () => {
    registration.unregister()
  }
}
