import { i18n } from "@/utils/i18n"
import { useSidePanelShortcuts } from "@/utils/side-panel-shortcuts"
import { ConfigDetailSection } from "../../components/config-detail-section"
import { PageLayout } from "../../components/page-layout"
import { ActionShortcuts } from "./action-shortcuts"
import { DifficultWordsShortcut } from "./difficult-words-shortcut"
import { InputTranslationHotkey } from "./input-translation-hotkey"
import { NodeTranslationHotkey } from "./node-translation-hotkey"
import { PageTranslationShortcut } from "./page-translation-shortcut"
import { SelectionAnnotationModeShortcut } from "./selection-annotation-mode-shortcut"
import { SelectionAnnotationShortcut } from "./selection-annotation-shortcut"
import { SelectionSpeakShortcut } from "./selection-speak-shortcut"
import { SelectionTranslationShortcut } from "./selection-translation-shortcut"
import {
  getBrowserCommands,
  SidePanelShortcutRows,
  SidePanelShortcutsContext,
} from "./side-panel-shortcuts"
import { SubtitlesToggleShortcut } from "./subtitles-toggle-shortcut"
import { TranslationHubShortcut } from "./translation-hub-shortcut"
import { TranslationModeShortcut } from "./translation-mode-shortcut"

/**
 * Drilled into from Preference. The reading shortcuts in one flat list: few enough that
 * headings between them would only get in the way. They come first, narrowing scope as the list
 * goes down; the Translation Hub row is last of them because it opens a page instead of acting on
 * what is already on screen. The side panel's keys follow, the browser's rather than ours, and
 * the AI actions last as a section of their own: there is one row per action, as many as the
 * user has made.
 */
export function ShortcutsPage() {
  const sidePanelShortcuts = useSidePanelShortcuts(getBrowserCommands)

  return (
    <SidePanelShortcutsContext value={sidePanelShortcuts}>
      <PageLayout
        title={i18n.t("options.preference.title")}
        description={i18n.t("options.preference.pageDescription")}
        innerClassName="flex flex-col gap-10"
      >
        <ConfigDetailSection backTo="/preference" title={i18n.t("options.shortcuts.title")}>
          <PageTranslationShortcut />
          <TranslationModeShortcut />
          <DifficultWordsShortcut />
          <SelectionTranslationShortcut />
          <SelectionSpeakShortcut />
          <SelectionAnnotationShortcut />
          <SelectionAnnotationModeShortcut />
          <SubtitlesToggleShortcut />
          <NodeTranslationHotkey />
          <InputTranslationHotkey />
          <TranslationHubShortcut />
        </ConfigDetailSection>
        <SidePanelShortcutRows />
        <ActionShortcuts />
      </PageLayout>
    </SidePanelShortcutsContext>
  )
}
