import type { Config } from "@/types/config/config"
import type { SidePanelCommandId } from "@/utils/constants/side-panel-commands"
import type { SidePanelShortcuts } from "@/utils/side-panel-shortcuts"
import { getDifficultWordsShortcut } from "@/utils/constants/difficult-words"
import {
  getAnnotationModeShortcut,
  getAnnotationShortcut,
  getSpeakShortcut,
} from "@/utils/constants/selection"
import { getSelectionToolbarActions } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { isSameShortcut } from "@/utils/shortcut"

/** One recorded key combination on the Shortcuts page, by the id of its row. */
export interface ShortcutBinding {
  id: string
  title: string
  shortcut: string
}

export function getActionShortcutId(actionId: string) {
  return `action-shortcut-${actionId}`
}

export const SIDE_PANEL_SHORTCUT_IDS: Record<SidePanelCommandId, string> = {
  panel: "side-panel-shortcut",
  translate: "side-panel-translate-shortcut",
}

/**
 * Every key combination Read Frog listens for on a page. They all hear the same keystrokes, so
 * two of them on one key would both run. Hover translation and input translation are in only
 * while they use a custom shortcut: their other hotkeys are a single key, a long press or three
 * spaces, not a combination. Difficult
 * words is in whenever its row shows (`isDifficultWordsShownFor`): a signed-out reader can set
 * its key, and the page listens for it once they sign in.
 *
 * The side panel's keys are the browser's (`sidePanel`, null until read): the browser takes
 * them before the page sees them, so a page key on the same keys never runs.
 */
export function getShortcutBindings(
  config: Config,
  { difficultWords, sidePanel }: { difficultWords: boolean; sidePanel?: SidePanelShortcuts | null },
): ShortcutBinding[] {
  const { features } = config.selectionToolbar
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
    ...(difficultWords
      ? [
          {
            id: "difficult-words-shortcut",
            title: i18n.t("options.shortcuts.difficultWords.title"),
            shortcut: getDifficultWordsShortcut(config.difficultWords),
          },
        ]
      : []),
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
    ...(sidePanel
      ? [
          {
            id: SIDE_PANEL_SHORTCUT_IDS.panel,
            title: i18n.t("options.shortcuts.sidePanel.panel.title"),
            shortcut: sidePanel.panel.shortcut,
          },
          {
            id: SIDE_PANEL_SHORTCUT_IDS.translate,
            title: i18n.t("options.shortcuts.sidePanel.translate.title"),
            shortcut: sidePanel.translate.shortcut,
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
