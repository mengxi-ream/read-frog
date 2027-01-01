import type { Config } from "@/types/config/config"
import type { SidePanelShortcutId } from "@/utils/constants/side-panel-shortcuts"
import { getDifficultWordsShortcut } from "@/utils/constants/difficult-words"
import { getOriginalShortcut } from "@/utils/constants/manga"
import {
  getAnnotationModeShortcut,
  getAnnotationShortcut,
  getSpeakShortcut,
} from "@/utils/constants/selection"
import { getSidePanelShortcuts } from "@/utils/constants/side-panel-shortcuts"
import { getSelectionToolbarActions } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { isSameShortcut } from "@/utils/shortcut"
import { hasSidePanel } from "@/utils/side-panel"

/** One recorded key combination on the Shortcuts page, by the id of its row. */
export interface ShortcutBinding {
  id: string
  title: string
  shortcut: string
}

export function getActionShortcutId(actionId: string) {
  return `action-shortcut-${actionId}`
}

export const ORIGINAL_SHORTCUT_ID = "original-shortcut"

export const SIDE_PANEL_SHORTCUT_IDS: Record<SidePanelShortcutId, string> = {
  panel: "side-panel-shortcut",
  translate: "side-panel-translate-shortcut",
}

/**
 * Every key combination Read Frog listens for on a page. They all hear the same keystrokes, so
 * two of them on one key would both run. Hover translation and input translation are in only
 * while they use a custom shortcut: their other hotkeys are a single key, a long press or three
 * spaces, not a combination. Difficult
 * words is in for a signed-out reader too: they can set its key, and the page listens for it
 * once they sign in. The side panel's keys are in wherever their rows show (`hasSidePanel`), and
 * the originals' key is for an account with manga translation (`mangaAllowed`).
 */
export function getShortcutBindings(config: Config, mangaAllowed: boolean): ShortcutBinding[] {
  const { features } = config.selectionToolbar
  const sidePanel = getSidePanelShortcuts(config.sidePanel)
  const { node } = config.pageTranslation
  const { inputTranslation } = config
  return [
    {
      id: "page-translation-shortcut",
      title: i18n.t("options.shortcuts.pageTranslation.title"),
      shortcut: config.pageTranslation.page.shortcut,
    },
    {
      id: "translation-mode-shortcut",
      title: i18n.t("options.shortcuts.translationMode.title"),
      shortcut: config.pageTranslation.modeShortcut,
    },
    {
      id: "difficult-words-shortcut",
      title: i18n.t("options.shortcuts.difficultWords.title"),
      shortcut: getDifficultWordsShortcut(config.difficultWords),
    },
    {
      id: "selection-translation-shortcut",
      title: i18n.t("options.shortcuts.selectionTranslation.title"),
      shortcut: features.translate.shortcut,
    },
    {
      id: "selection-speak-shortcut",
      title: i18n.t("options.shortcuts.selectionSpeak.title"),
      shortcut: getSpeakShortcut(features.speak),
    },
    {
      id: "selection-annotation-shortcut",
      title: i18n.t("options.shortcuts.selectionAnnotation.title"),
      shortcut: getAnnotationShortcut(config.selectionToolbar.annotation),
    },
    {
      id: "selection-annotation-mode-shortcut",
      title: i18n.t("options.shortcuts.selectionAnnotationMode.title"),
      shortcut: getAnnotationModeShortcut(config.selectionToolbar.annotation),
    },
    {
      id: "subtitles-toggle-shortcut",
      title: i18n.t("options.shortcuts.subtitlesToggle.title"),
      shortcut: config.videoSubtitles.toggleShortcut,
    },
    ...(mangaAllowed
      ? [
          {
            id: ORIGINAL_SHORTCUT_ID,
            title: i18n.t("options.shortcuts.original.title"),
            shortcut: getOriginalShortcut(config.manga),
          },
        ]
      : []),
    ...(node.hotkey === "custom"
      ? [
          {
            id: "node-translation-shortcut",
            title: i18n.t("options.shortcuts.nodeTranslation.title"),
            shortcut: node.shortcut,
          },
        ]
      : []),
    ...(inputTranslation.hotkey === "custom"
      ? [
          {
            id: "input-translation-shortcut",
            title: i18n.t("options.shortcuts.inputTranslation.title"),
            shortcut: inputTranslation.shortcut,
          },
        ]
      : []),
    {
      id: "translation-hub-shortcut",
      title: i18n.t("options.shortcuts.translationHub.title"),
      shortcut: config.translationHub.shortcut,
    },
    ...getSelectionToolbarActions(config.selectionToolbar).map((action) => ({
      id: getActionShortcutId(action.id),
      title: action.name,
      shortcut: action.shortcut ?? "",
    })),
    ...(hasSidePanel()
      ? [
          {
            id: SIDE_PANEL_SHORTCUT_IDS.panel,
            title: i18n.t("options.shortcuts.sidePanel.panel.title"),
            shortcut: sidePanel.panel,
          },
          {
            id: SIDE_PANEL_SHORTCUT_IDS.translate,
            title: i18n.t("options.shortcuts.sidePanel.translate.title"),
            shortcut: sidePanel.translate,
          },
        ]
      : []),
  ]
}

/** The other binding already on these keys, if one is. */
export function findShortcutOwner(
  bindings: ShortcutBinding[],
  id: string,
  shortcut: string,
): ShortcutBinding | undefined {
  return bindings.find((binding) => binding.id !== id && isSameShortcut(binding.shortcut, shortcut))
}
