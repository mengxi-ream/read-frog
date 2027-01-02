import type { GeneratedI18nStructure } from "#i18n"
import type { SidebarPagePath } from "../app-sidebar/nav-items"
import type { BetaFeatureId } from "@/types/config/beta-experience"
import type { FeatureTag } from "@/utils/features"
import { BETA_FEATURES } from "@/utils/beta-features"
import {
  CONNECTED_APPS_SECTION_ID,
  CUSTOM_ACTION_LAYOUT_SECTION_ID,
  CUSTOM_ACTION_NOTEBASE_SECTION_ID,
  getConnectedAppCardId,
  SIMPLE_MODE_SECTION_ID,
  SITE_INTROS_SECTION_ID,
} from "@/utils/navigation"
import { SIDEBAR_PAGES } from "../app-sidebar/nav-items"
import { MANUAL_SYNC_DESCRIPTION_KEY } from "../pages/preference/config/manual-sync/description"

type I18nKey = keyof GeneratedI18nStructure

export interface SearchItem {
  /** Where on the page to scroll. A page's own entry has none: it opens the page. */
  sectionId?: string
  route: string
  titleKey: string
  descriptionKey?: string
  pageKey: string
  /** The heading of the section the setting sits under, so a search for that heading finds it. */
  sectionKey?: string
  /**
   * The feature a section belongs to when its page does not, so simple mode takes it away
   * with that feature, like the feature's pages: choosing it lands on the feature's switch.
   */
  feature?: FeatureTag
  /**
   * Found only where its section can show. sidePanel: in a browser with a side panel.
   * pdfViewerButton: in browsers whose own PDF viewer can show the button. manga: for an account
   * the server lets use manga translation. pictureButtons: for such an account on a computer.
   * googleDrive: where the settings have Drive sync. phone and computer: on that kind of device.
   */
  gate?:
    | "sidePanel"
    | "pdfViewerButton"
    | "manga"
    | "pictureButtons"
    | "googleDrive"
    | "phone"
    | "computer"
  /** Present on per-feature beta rows so availability follows the registry. */
  betaFeatureId?: BetaFeatureId
}

type SearchItemDefinition = Omit<
  SearchItem,
  "titleKey" | "descriptionKey" | "pageKey" | "sectionKey"
> & {
  titleKey: I18nKey
  descriptionKey?: I18nKey
  pageKey: I18nKey
  sectionKey?: I18nKey
}

/** Pages the sidebar shows only where their gate is open. */
const PAGE_GATES: Partial<Record<SidebarPagePath, SearchItem["gate"]>> = {
  "/chat": "sidePanel",
  "/manga": "manga",
}

const SETTING_ITEMS = [
  // Advanced page
  {
    // The page's Features section, under the description that says what turning a feature off
    // does. Not its first row: the row a link names lights up as the one it pointed at.
    sectionId: SIMPLE_MODE_SECTION_ID,
    route: "/advanced/simple-mode",
    titleKey: "options.simpleMode.title",
    descriptionKey: "options.simpleMode.pageDescription",
    pageKey: "options.simpleMode.title",
  },
  {
    // In the page's Tips section, after the features.
    sectionId: SITE_INTROS_SECTION_ID,
    route: "/advanced/simple-mode",
    titleKey: "options.simpleMode.tips.siteIntros.title",
    descriptionKey: "options.simpleMode.tips.siteIntros.description",
    pageKey: "options.simpleMode.title",
    sectionKey: "options.simpleMode.tips.title",
  },
  {
    sectionId: "glossary-applies-to",
    route: "/advanced/glossary",
    titleKey: "options.advanced.glossary.appliesTo.title",
    descriptionKey: "options.advanced.glossary.appliesTo.description",
    pageKey: "options.advanced.glossary.title",
  },
  {
    sectionId: "glossary-library",
    route: "/advanced/glossary",
    titleKey: "options.advanced.glossary.library.title",
    descriptionKey: "options.advanced.glossary.library.description",
    pageKey: "options.advanced.glossary.title",
  },
  {
    sectionId: "site-rules-user-rules",
    route: "/advanced/site-rules",
    titleKey: "options.siteRules.userRules.title",
    descriptionKey: "options.siteRules.userRules.description",
    pageKey: "options.siteRules.title",
  },
  {
    sectionId: "site-rules-built-in",
    route: "/advanced/site-rules",
    titleKey: "options.siteRules.builtIn.title",
    descriptionKey: "options.siteRules.builtIn.description",
    pageKey: "options.siteRules.title",
  },
  {
    sectionId: "analytics",
    route: "/advanced/other-settings",
    titleKey: "options.advanced.otherSettings.userExperience.analytics.title",
    descriptionKey: "options.advanced.otherSettings.userExperience.analytics.description",
    pageKey: "options.advanced.otherSettings.title",
    sectionKey: "options.advanced.otherSettings.userExperience.title",
  },
  // Usage page
  {
    sectionId: "built-in-ai-usage",
    route: "/usage",
    titleKey: "options.apiProviders.builtInAiUsage.title",
    pageKey: "options.usage.title",
  },
  {
    sectionId: "subtitles-ai-quota",
    route: "/usage",
    feature: "videoSubtitles",
    titleKey: "options.videoSubtitles.aiQuota.title",
    descriptionKey: "options.videoSubtitles.aiQuota.description",
    pageKey: "options.usage.title",
  },
  {
    sectionId: "manga-quota",
    route: "/usage",
    feature: "manga",
    gate: "manga",
    titleKey: "manga.usage.title",
    descriptionKey: "manga.usage.description",
    pageKey: "options.usage.title",
  },
  // Preference page
  {
    sectionId: "this-phone",
    route: "/preference",
    gate: "phone",
    titleKey: "options.preference.thisPhone.title",
    descriptionKey: "options.preference.thisPhone.description",
    pageKey: "options.preference.title",
  },
  {
    // Titled with the section, so "appearance" still finds a row that reads "Theme".
    sectionId: "theme",
    route: "/preference",
    titleKey: "options.preference.appearanceAndLanguage.title",
    descriptionKey: "options.preference.appearanceAndLanguage.theme.description",
    pageKey: "options.preference.title",
  },
  {
    sectionId: "interface-language",
    route: "/preference",
    titleKey: "options.preference.appearanceAndLanguage.interfaceLanguage.title",
    descriptionKey: "options.preference.appearanceAndLanguage.interfaceLanguage.description",
    pageKey: "options.preference.title",
  },
  {
    sectionId: "translation-source-language",
    route: "/preference",
    titleKey: "options.preference.translationLanguage.sourceCode.title",
    descriptionKey: "options.preference.translationLanguage.sourceCode.description",
    pageKey: "options.preference.title",
    sectionKey: "options.preference.translationLanguage.title",
  },
  {
    sectionId: "translation-target-language",
    route: "/preference",
    titleKey: "options.preference.translationLanguage.targetCode.title",
    descriptionKey: "options.preference.translationLanguage.targetCode.description",
    pageKey: "options.preference.title",
    sectionKey: "options.preference.translationLanguage.title",
  },
  {
    // Its own page, drilled into from the Preference page's Extension activation section.
    sectionId: "site-control-mode",
    route: "/preference/extension-activation",
    titleKey: "options.preference.extensionActivation.mode.title",
    descriptionKey: "options.preference.extensionActivation.mode.description",
    pageKey: "options.preference.title",
    sectionKey: "options.preference.extensionActivation.title",
  },
  {
    sectionId: "cloud-sync",
    route: "/preference",
    titleKey: "options.preference.config.cloudSync.title",
    descriptionKey: "options.preference.config.cloudSync.description",
    pageKey: "options.preference.title",
    sectionKey: "options.preference.config.title",
  },
  {
    // Its own page, drilled into from the Preference page's Config section.
    sectionId: "manual-sync",
    route: "/preference/manual-sync",
    titleKey: "options.preference.config.manualSyncPage.title",
    descriptionKey: MANUAL_SYNC_DESCRIPTION_KEY,
    pageKey: "options.preference.title",
    sectionKey: "options.preference.config.title",
  },
  {
    sectionId: "google-drive-sync",
    route: "/preference/manual-sync",
    gate: "googleDrive",
    titleKey: "options.preference.config.googleDrive.title",
    descriptionKey: "options.preference.config.googleDrive.description",
    pageKey: "options.preference.title",
    sectionKey: "options.preference.config.manualSyncPage.title",
  },
  {
    sectionId: "manual-config-sync",
    route: "/preference/manual-sync",
    titleKey: "options.preference.config.manualSync.title",
    descriptionKey: "options.preference.config.manualSync.description",
    pageKey: "options.preference.title",
    sectionKey: "options.preference.config.manualSyncPage.title",
  },
  {
    // Its own page, drilled into from the Preference page's Config section.
    sectionId: "config-backup",
    route: "/preference/config-backup",
    titleKey: "options.preference.config.backup.title",
    descriptionKey: "options.preference.config.backup.description",
    pageKey: "options.preference.title",
    sectionKey: "options.preference.config.title",
  },
  {
    sectionId: "reset-config",
    route: "/preference",
    titleKey: "options.preference.config.reset.title",
    descriptionKey: "options.preference.config.reset.description",
    pageKey: "options.preference.title",
    sectionKey: "options.preference.config.title",
  },
  {
    sectionId: "beta-experience",
    route: "/preference",
    titleKey: "options.preference.betaExperience.title",
    descriptionKey: "options.preference.betaExperience.description",
    pageKey: "options.preference.title",
  },
  ...BETA_FEATURES.map((feature): SearchItemDefinition => ({
    sectionId: feature.sectionId,
    route: "/preference",
    betaFeatureId: feature.id,
    titleKey: feature.titleKey,
    descriptionKey: feature.descriptionKey,
    pageKey: "options.preference.title",
  })),

  // Shortcuts page, inside Preference
  {
    sectionId: "page-translation-shortcut",
    route: "/preference/shortcuts",
    titleKey: "options.shortcuts.pageTranslation.title",
    descriptionKey: "options.shortcuts.pageTranslation.description",
    pageKey: "options.shortcuts.title",
  },
  {
    sectionId: "translation-mode-shortcut",
    route: "/preference/shortcuts",
    titleKey: "options.shortcuts.translationMode.title",
    descriptionKey: "options.shortcuts.translationMode.description",
    pageKey: "options.shortcuts.title",
  },
  {
    sectionId: "difficult-words-shortcut",
    route: "/preference/shortcuts",
    titleKey: "options.shortcuts.difficultWords.title",
    descriptionKey: "options.shortcuts.difficultWords.description",
    pageKey: "options.shortcuts.title",
    feature: "difficultWords",
  },
  {
    sectionId: "selection-translation-shortcut",
    route: "/preference/shortcuts",
    titleKey: "options.shortcuts.selectionTranslation.title",
    descriptionKey: "options.shortcuts.selectionTranslation.description",
    pageKey: "options.shortcuts.title",
  },
  {
    sectionId: "selection-speak-shortcut",
    route: "/preference/shortcuts",
    titleKey: "options.shortcuts.selectionSpeak.title",
    descriptionKey: "options.shortcuts.selectionSpeak.description",
    pageKey: "options.shortcuts.title",
  },
  {
    sectionId: "selection-annotation-shortcut",
    route: "/preference/shortcuts",
    titleKey: "options.shortcuts.selectionAnnotation.title",
    descriptionKey: "options.shortcuts.selectionAnnotation.description",
    pageKey: "options.shortcuts.title",
  },
  {
    sectionId: "selection-annotation-mode-shortcut",
    route: "/preference/shortcuts",
    titleKey: "options.shortcuts.selectionAnnotationMode.title",
    descriptionKey: "options.shortcuts.selectionAnnotationMode.description",
    pageKey: "options.shortcuts.title",
  },
  {
    sectionId: "subtitles-toggle-shortcut",
    route: "/preference/shortcuts",
    titleKey: "options.shortcuts.subtitlesToggle.title",
    descriptionKey: "options.shortcuts.subtitlesToggle.description",
    pageKey: "options.shortcuts.title",
  },
  {
    sectionId: "node-translation-hotkey",
    route: "/preference/shortcuts",
    titleKey: "options.shortcuts.nodeTranslation.title",
    descriptionKey: "options.shortcuts.nodeTranslation.description",
    pageKey: "options.shortcuts.title",
  },
  {
    sectionId: "input-translation-hotkey",
    route: "/preference/shortcuts",
    titleKey: "options.shortcuts.inputTranslation.title",
    descriptionKey: "options.shortcuts.inputTranslation.description",
    pageKey: "options.shortcuts.title",
  },
  {
    sectionId: "original-shortcut",
    route: "/preference/shortcuts",
    gate: "manga",
    titleKey: "options.shortcuts.original.title",
    descriptionKey: "options.shortcuts.original.description",
    pageKey: "options.shortcuts.title",
  },
  {
    sectionId: "translation-hub-shortcut",
    route: "/preference/shortcuts",
    titleKey: "options.shortcuts.translationHub.title",
    descriptionKey: "options.shortcuts.translationHub.description",
    pageKey: "options.shortcuts.title",
  },
  {
    sectionId: "side-panel-shortcut",
    route: "/preference/shortcuts",
    gate: "sidePanel",
    feature: "sidePanel",
    titleKey: "options.shortcuts.sidePanel.panel.title",
    descriptionKey: "options.shortcuts.sidePanel.panel.description",
    pageKey: "options.shortcuts.title",
    sectionKey: "options.shortcuts.sidePanel.title",
  },
  {
    sectionId: "side-panel-translate-shortcut",
    route: "/preference/shortcuts",
    gate: "sidePanel",
    feature: "sidePanel",
    titleKey: "options.shortcuts.sidePanel.translate.title",
    descriptionKey: "options.shortcuts.sidePanel.translate.description",
    pageKey: "options.shortcuts.title",
    sectionKey: "options.shortcuts.sidePanel.title",
  },
  {
    sectionId: "selection-action-shortcuts",
    route: "/preference/shortcuts",
    titleKey: "options.shortcuts.actions.title",
    descriptionKey: "options.shortcuts.actions.description",
    pageKey: "options.shortcuts.title",
  },

  // API Providers page
  {
    sectionId: "provider-config",
    route: "/api-providers",
    titleKey: "options.apiProviders.configTitle",
    descriptionKey: "options.apiProviders.description",
    pageKey: "options.apiProviders.title",
  },
  {
    sectionId: "feature-providers",
    route: "/api-providers",
    titleKey: "options.apiProviders.featureProviders.title",
    descriptionKey: "options.apiProviders.featureProviders.description",
    pageKey: "options.apiProviders.title",
  },
  {
    sectionId: "language-detection",
    route: "/api-providers",
    titleKey: "options.apiProviders.languageDetection.title",
    descriptionKey: "options.apiProviders.languageDetection.description",
    pageKey: "options.apiProviders.title",
  },
  {
    sectionId: "ai-content-aware",
    route: "/api-providers",
    titleKey: "options.apiProviders.aiContentAware.title",
    descriptionKey: "options.apiProviders.aiContentAware.description",
    pageKey: "options.apiProviders.title",
  },

  // Custom Actions page
  {
    sectionId: "custom-actions",
    route: "/custom-actions",
    titleKey: "options.selectionToolbar.customActions.title",
    descriptionKey: "options.selectionToolbar.customActions.description",
    pageKey: "options.selectionToolbar.customActions.title",
  },
  {
    // The Layout heading in the Config tab; the scroll switches to that tab first.
    sectionId: CUSTOM_ACTION_LAYOUT_SECTION_ID,
    route: "/custom-actions",
    titleKey: "options.selectionToolbar.customActions.form.layout.title",
    descriptionKey: "options.selectionToolbar.customActions.form.layout.description",
    pageKey: "options.selectionToolbar.customActions.title",
  },
  {
    // The "Save to" tab trigger, where the Notebase settings are; the scroll activates it.
    sectionId: CUSTOM_ACTION_NOTEBASE_SECTION_ID,
    route: "/custom-actions",
    titleKey: "options.selectionToolbar.customActions.form.notebase.title",
    descriptionKey: "options.selectionToolbar.customActions.form.notebase.description",
    pageKey: "options.selectionToolbar.customActions.title",
  },
  {
    sectionId: CONNECTED_APPS_SECTION_ID,
    route: "/custom-actions",
    titleKey: "connectedApps.settings.title",
    descriptionKey: "connectedApps.settings.description",
    pageKey: "options.selectionToolbar.customActions.title",
  },
  {
    sectionId: getConnectedAppCardId("anki"),
    route: "/custom-actions",
    titleKey: "connectedApps.names.anki",
    pageKey: "options.selectionToolbar.customActions.title",
    sectionKey: "connectedApps.settings.title",
  },
  {
    sectionId: getConnectedAppCardId("maimemo"),
    route: "/custom-actions",
    titleKey: "connectedApps.names.maimemo",
    pageKey: "options.selectionToolbar.customActions.title",
    sectionKey: "connectedApps.settings.title",
  },

  // Translation page
  {
    sectionId: "translation-mode",
    route: "/page-translation",
    titleKey: "options.translation.preference.translationMode.title",
    descriptionKey: "options.translation.preference.translationMode.description",
    pageKey: "options.translation.title",
    sectionKey: "options.translation.preference.title",
  },
  {
    sectionId: "translate-range",
    route: "/page-translation",
    titleKey: "options.translation.preference.translateRange.title",
    descriptionKey: "options.translation.preference.translateRange.description",
    pageKey: "options.translation.title",
    sectionKey: "options.translation.preference.title",
  },
  {
    sectionId: "translate-title",
    route: "/page-translation",
    titleKey: "options.translation.preference.translateTitle.title",
    descriptionKey: "options.translation.preference.translateTitle.description",
    pageKey: "options.translation.title",
    sectionKey: "options.translation.preference.title",
  },
  {
    sectionId: "translation-gestures",
    route: "/page-translation",
    gate: "phone",
    titleKey: "options.translation.gestures.title",
    descriptionKey: "options.translation.gestures.paragraph.description",
    pageKey: "options.translation.title",
  },
  {
    // Titled with the section, so the row that reads "Enable" is still findable on its own.
    sectionId: "hover-translation",
    route: "/page-translation",
    gate: "computer",
    titleKey: "options.translation.hoverTranslation.title",
    descriptionKey: "options.translation.hoverTranslation.enable.description",
    pageKey: "options.translation.title",
  },
  {
    sectionId: "picture-buttons",
    route: "/page-translation",
    feature: "imageTranslation",
    gate: "pictureButtons",
    titleKey: "options.translation.pictures.buttons.title",
    descriptionKey: "options.translation.pictures.buttons.description",
    pageKey: "options.translation.title",
    sectionKey: "options.translation.pictures.title",
  },
  {
    sectionId: "picture-buttons-hidden-sites",
    route: "/page-translation",
    feature: "imageTranslation",
    gate: "pictureButtons",
    titleKey: "options.translation.pictures.hiddenSites.title",
    descriptionKey: "options.translation.pictures.hiddenSites.description",
    pageKey: "options.translation.title",
    sectionKey: "options.translation.pictures.title",
  },
  {
    sectionId: "translation-style",
    route: "/page-translation",
    titleKey: "options.translation.translationStyle.title",
    descriptionKey: "options.translation.translationStyle.description",
    pageKey: "options.translation.title",
  },
  {
    // Its own page, drilled into from the Translation Display Style section.
    sectionId: "custom-css",
    route: "/page-translation/custom-css",
    titleKey: "options.translation.translationStyle.cssEditor",
    descriptionKey: "options.translation.translationStyle.cssEditorDescription",
    pageKey: "options.translation.title",
  },
  {
    // Its own page, drilled into from the Translation page's Personalized Prompts section.
    sectionId: "personalized-prompts",
    route: "/page-translation/prompts",
    titleKey: "options.translation.personalizedPrompts.title",
    descriptionKey: "options.translation.personalizedPrompts.description",
    pageKey: "options.translation.title",
  },
  {
    // Its own page, drilled into from the Translation control section.
    sectionId: "auto-translate-website",
    route: "/page-translation/translation-control/auto-translate-websites",
    titleKey: "options.translation.translationControl.autoTranslateWebsite.title",
    descriptionKey: "options.translation.translationControl.autoTranslateWebsite.description",
    pageKey: "options.translation.title",
    sectionKey: "options.translation.translationControl.title",
  },
  {
    // Its own page, drilled into from the Translation control section.
    sectionId: "never-auto-translate-website",
    route: "/page-translation/translation-control/never-auto-translate-websites",
    titleKey: "options.translation.translationControl.neverAutoTranslateWebsite.title",
    descriptionKey: "options.translation.translationControl.neverAutoTranslateWebsite.description",
    pageKey: "options.translation.title",
    sectionKey: "options.translation.translationControl.title",
  },
  {
    // On the Translation control page, drilled into from the Translation page.
    sectionId: "auto-translate-languages",
    route: "/page-translation/translation-control",
    titleKey: "options.translation.translationControl.autoTranslateLanguages.title",
    descriptionKey: "options.translation.translationControl.autoTranslateLanguages.description",
    pageKey: "options.translation.title",
    sectionKey: "options.translation.translationControl.title",
  },
  {
    sectionId: "skip-languages",
    route: "/page-translation/translation-control",
    titleKey: "options.translation.translationControl.skipLanguages.title",
    descriptionKey: "options.translation.translationControl.skipLanguages.description",
    pageKey: "options.translation.title",
    sectionKey: "options.translation.translationControl.title",
  },
  {
    // On the Translation queue page, drilled into from the Translation page.
    sectionId: "request-rate",
    route: "/page-translation/translation-queue",
    titleKey: "options.translation.translationQueue.requestQueueConfig.title",
    pageKey: "options.translation.title",
    sectionKey: "options.translation.translationQueue.title",
  },
  {
    sectionId: "request-batch",
    route: "/page-translation/translation-queue",
    titleKey: "options.translation.translationQueue.batchQueueConfig.title",
    descriptionKey: "options.translation.translationQueue.batchQueueConfig.description",
    pageKey: "options.translation.title",
    sectionKey: "options.translation.translationQueue.title",
  },
  {
    sectionId: "request-timeout",
    route: "/page-translation/translation-queue",
    titleKey: "options.translation.translationQueue.requestTimeout.title",
    descriptionKey: "options.translation.translationQueue.requestTimeout.description",
    pageKey: "options.translation.title",
    sectionKey: "options.translation.translationQueue.title",
  },
  {
    sectionId: "preload-config",
    route: "/page-translation/translation-queue",
    titleKey: "options.translation.translationQueue.preloadConfig.title",
    descriptionKey: "options.translation.translationQueue.preloadConfig.description",
    pageKey: "options.translation.title",
    sectionKey: "options.translation.translationQueue.title",
  },
  {
    sectionId: "small-paragraph-filter",
    route: "/page-translation/translation-control",
    titleKey: "options.translation.translationControl.smallParagraphFilter.title",
    descriptionKey: "options.translation.translationControl.smallParagraphFilter.description",
    pageKey: "options.translation.title",
    sectionKey: "options.translation.translationControl.title",
  },
  {
    sectionId: "clear-cache",
    route: "/page-translation",
    titleKey: "options.translation.cache.clearCache.title",
    descriptionKey: "options.translation.cache.clearCache.description",
    pageKey: "options.translation.title",
    sectionKey: "options.translation.cache.title",
  },

  // Manga page
  {
    sectionId: "manga-auto-translate",
    route: "/manga",
    gate: "manga",
    titleKey: "options.manga.autoTranslate.title",
    descriptionKey: "options.manga.autoTranslate.description",
    pageKey: "options.manga.title",
    sectionKey: "options.manga.sectionTitle",
  },
  {
    // Its own page, drilled into from the manga page.
    sectionId: "manga-sites",
    route: "/manga/sites",
    gate: "manga",
    titleKey: "options.manga.sites.title",
    pageKey: "options.manga.title",
    sectionKey: "options.manga.sectionTitle",
  },

  // File Translation page
  {
    sectionId: "pdf",
    route: "/file-translation",
    titleKey: "options.pdf.title",
    descriptionKey: "options.pdf.description",
    pageKey: "options.fileTranslation.title",
  },
  {
    sectionId: "ebooks",
    route: "/file-translation",
    titleKey: "options.ebooks.title",
    descriptionKey: "options.ebooks.description",
    pageKey: "options.fileTranslation.title",
  },
  {
    sectionId: "pdf-viewer-button",
    route: "/file-translation",
    gate: "pdfViewerButton",
    titleKey: "options.pdf.read.viewerButton.title",
    descriptionKey: "options.pdf.read.viewerButton.description",
    pageKey: "options.fileTranslation.title",
    sectionKey: "options.fileTranslation.settings",
  },
  {
    sectionId: "ebook-translation",
    route: "/file-translation",
    titleKey: "options.ebooks.translation.title",
    descriptionKey: "options.ebooks.translation.description",
    pageKey: "options.fileTranslation.title",
    sectionKey: "options.fileTranslation.settings",
  },

  // Notebase page
  {
    sectionId: "notebase-review",
    route: "/notebase",
    titleKey: "options.notebase.review.title",
    descriptionKey: "options.notebase.pageDescription",
    pageKey: "options.notebase.title",
    sectionKey: "options.notebase.yours.title",
  },
  {
    sectionId: "notebase-manage",
    route: "/notebase",
    titleKey: "options.notebase.manage.title",
    descriptionKey: "options.notebase.manage.description",
    pageKey: "options.notebase.title",
    sectionKey: "options.notebase.yours.title",
  },
  {
    sectionId: "notebase-save",
    route: "/notebase",
    titleKey: "options.notebase.save.title",
    descriptionKey: "options.notebase.save.selection.description",
    pageKey: "options.notebase.title",
  },

  // Connect AI assistants page: its description names MCP, ChatGPT and Claude, so a search for
  // any of them finds it.
  {
    sectionId: "mcp-connect",
    route: "/mcp",
    titleKey: "options.mcp.connect.title",
    descriptionKey: "options.mcp.pageDescription",
    pageKey: "options.mcp.title",
  },
  {
    sectionId: "mcp-other-clients",
    route: "/mcp",
    titleKey: "options.mcp.connect.other.title",
    descriptionKey: "options.mcp.connect.other.description",
    pageKey: "options.mcp.title",
  },
  {
    sectionId: "mcp-prompts",
    route: "/mcp",
    titleKey: "options.mcp.prompts.title",
    pageKey: "options.mcp.title",
  },
  {
    sectionId: "mcp-manage",
    route: "/mcp",
    titleKey: "options.mcp.manage.title",
    descriptionKey: "options.mcp.manage.description",
    pageKey: "options.mcp.title",
  },

  // Floating Button page
  {
    sectionId: "floating-button-visible",
    route: "/floating-button",
    titleKey: "options.floatingButton.display.visible.title",
    descriptionKey: "options.floatingButton.display.visible.description",
    pageKey: "options.floatingButton.title",
    sectionKey: "options.floatingButton.display.title",
  },
  {
    sectionId: "floating-button-side",
    route: "/floating-button",
    titleKey: "options.floatingButton.display.side.title",
    descriptionKey: "options.floatingButton.display.side.description",
    pageKey: "options.floatingButton.title",
    sectionKey: "options.floatingButton.display.title",
  },
  {
    sectionId: "floating-button-disabled-sites",
    route: "/floating-button",
    titleKey: "options.floatingButton.display.disabledSites.title",
    descriptionKey: "options.floatingButton.display.disabledSites.description",
    pageKey: "options.floatingButton.title",
    sectionKey: "options.floatingButton.display.title",
  },
  {
    sectionId: "floating-button-click-action",
    route: "/floating-button",
    gate: "sidePanel",
    feature: "sidePanel",
    titleKey: "options.floatingButton.clickAction.title",
    descriptionKey: "options.floatingButton.clickAction.description",
    pageKey: "options.floatingButton.title",
  },

  // Selection Toolbar page
  {
    // Titled with the section, so "translate" and "speak" both find the rows that switch
    // them on without either row's one-word title standing alone in the results.
    sectionId: "selection-toolbar-actions",
    route: "/selection-toolbar",
    titleKey: "options.selectionToolbar.actions.title",
    descriptionKey: "options.selectionToolbar.actions.translate.description",
    pageKey: "options.selectionToolbar.title",
  },
  {
    sectionId: "selection-toolbar-note-suggestion",
    route: "/selection-toolbar",
    titleKey: "options.simpleMode.features.selectionToolbar.translate.noteSuggestion.title",
    descriptionKey: "options.selectionToolbar.actions.noteSuggestion.description",
    pageKey: "options.selectionToolbar.title",
  },
  {
    sectionId: "selection-toolbar-annotation",
    route: "/selection-toolbar",
    titleKey: "options.selectionToolbar.annotation.title",
    descriptionKey: "options.selectionToolbar.annotation.enable.description",
    pageKey: "options.selectionToolbar.title",
  },
  {
    sectionId: "selection-toolbar-visible",
    route: "/selection-toolbar",
    titleKey: "options.selectionToolbar.display.visible.title",
    descriptionKey: "options.selectionToolbar.display.visible.description",
    pageKey: "options.selectionToolbar.title",
    sectionKey: "options.selectionToolbar.display.title",
  },
  {
    sectionId: "selection-toolbar-placement",
    route: "/selection-toolbar",
    gate: "computer",
    titleKey: "options.selectionToolbar.display.placement.title",
    descriptionKey: "options.selectionToolbar.display.placement.description",
    pageKey: "options.selectionToolbar.title",
    sectionKey: "options.selectionToolbar.display.title",
  },
  {
    sectionId: "selection-toolbar-opacity",
    route: "/selection-toolbar",
    titleKey: "options.selectionToolbar.display.opacity.title",
    descriptionKey: "options.selectionToolbar.display.opacity.description",
    pageKey: "options.selectionToolbar.title",
    sectionKey: "options.selectionToolbar.display.title",
  },
  {
    sectionId: "selection-toolbar-disabled-sites",
    route: "/selection-toolbar",
    titleKey: "options.selectionToolbar.display.disabledSites.title",
    descriptionKey: "options.selectionToolbar.display.disabledSites.description",
    pageKey: "options.selectionToolbar.title",
    sectionKey: "options.selectionToolbar.display.title",
  },

  // Input Translation page
  {
    // Titled with the section, so "trigger" finds what runs input translation: three spaces
    // or the reader's own shortcut, whichever the section shows.
    sectionId: "input-translation-trigger",
    route: "/input-translation",
    titleKey: "options.inputTranslation.trigger.title",
    descriptionKey: "options.simpleMode.features.inputTranslation.description",
    pageKey: "options.inputTranslation.title",
  },
  {
    sectionId: "input-translation-threshold",
    route: "/input-translation",
    titleKey: "options.inputTranslation.trigger.threshold.title",
    descriptionKey: "options.inputTranslation.trigger.threshold.description",
    pageKey: "options.inputTranslation.title",
  },
  {
    sectionId: "input-translation-languages",
    route: "/input-translation",
    titleKey: "options.inputTranslation.languages.title",
    descriptionKey: "options.inputTranslation.languages.pair.description",
    pageKey: "options.inputTranslation.title",
  },
  {
    sectionId: "input-translation-cycle",
    route: "/input-translation",
    titleKey: "options.inputTranslation.languages.cycle.title",
    descriptionKey: "options.inputTranslation.languages.cycle.description",
    pageKey: "options.inputTranslation.title",
  },

  // Video Subtitles page
  {
    // Its own page, drilled into from the Enable row of the Basics section.
    sectionId: "subtitles-sites",
    route: "/video-subtitles/sites",
    titleKey: "options.videoSubtitles.preference.enable.title",
    descriptionKey: "options.videoSubtitles.preference.enable.description",
    pageKey: "options.videoSubtitles.title",
    sectionKey: "options.videoSubtitles.preference.title",
  },
  {
    sectionId: "subtitles-skip-languages",
    route: "/video-subtitles",
    titleKey: "options.translation.translationControl.skipLanguages.title",
    descriptionKey: "options.videoSubtitles.preference.skipLanguages.description",
    pageKey: "options.videoSubtitles.title",
    sectionKey: "options.videoSubtitles.preference.title",
  },
  {
    sectionId: "subtitles-prefer-target-language-track",
    route: "/video-subtitles",
    titleKey: "options.videoSubtitles.preference.preferTargetLanguageTrack.title",
    descriptionKey: "options.videoSubtitles.preference.preferTargetLanguageTrack.description",
    pageKey: "options.videoSubtitles.title",
    sectionKey: "options.videoSubtitles.preference.title",
  },
  {
    sectionId: "subtitles-ai-segmentation",
    route: "/video-subtitles",
    titleKey: "options.videoSubtitles.preference.aiSegmentation.title",
    descriptionKey: "options.videoSubtitles.preference.aiSegmentation.description",
    pageKey: "options.videoSubtitles.title",
    sectionKey: "options.videoSubtitles.preference.title",
  },
  {
    sectionId: "subtitles-word-lookup-action",
    route: "/video-subtitles",
    titleKey: "options.videoSubtitles.preference.wordLookupAction.title",
    descriptionKey: "options.videoSubtitles.preference.wordLookupAction.description",
    pageKey: "options.videoSubtitles.title",
    sectionKey: "options.videoSubtitles.preference.title",
  },
  {
    sectionId: "subtitles-pause-on-hover",
    route: "/video-subtitles",
    titleKey: "options.videoSubtitles.preference.pauseOnHover.title",
    descriptionKey: "options.videoSubtitles.preference.pauseOnHover.description",
    pageKey: "options.videoSubtitles.title",
    sectionKey: "options.videoSubtitles.preference.title",
  },
  {
    // Its own page, drilled into from the Video Subtitles page's Subtitle style section.
    sectionId: "subtitles-style",
    route: "/video-subtitles/style",
    titleKey: "options.videoSubtitles.style.title",
    descriptionKey: "options.videoSubtitles.style.description",
    pageKey: "options.videoSubtitles.title",
  },
  {
    // A page below the style page, drilled into from the custom CSS row at its bottom.
    sectionId: "subtitles-custom-css",
    route: "/video-subtitles/style/custom-css",
    titleKey: "options.videoSubtitles.style.customCSS.title",
    descriptionKey: "options.videoSubtitles.style.customCSS.description",
    pageKey: "options.videoSubtitles.title",
  },
  {
    sectionId: "subtitles-custom-css-preset",
    route: "/video-subtitles/style/custom-css",
    titleKey: "options.videoSubtitles.style.customCSS.presetTemplate",
    descriptionKey: "options.videoSubtitles.style.customCSS.presetTemplateDescription",
    pageKey: "options.videoSubtitles.title",
    sectionKey: "options.videoSubtitles.style.customCSS.title",
  },
  {
    // Its own page, drilled into from the Video Subtitles page's Custom prompts section.
    sectionId: "subtitles-custom-prompts",
    route: "/video-subtitles/prompts",
    titleKey: "options.videoSubtitles.customPrompts.title",
    descriptionKey: "options.videoSubtitles.customPrompts.description",
    pageKey: "options.videoSubtitles.title",
  },
  {
    // On the Subtitle queue page, drilled into from the Video Subtitles page.
    sectionId: "subtitles-request-rate",
    route: "/video-subtitles/subtitles-queue",
    titleKey: "options.videoSubtitles.subtitlesQueue.requestQueueConfig.title",
    pageKey: "options.videoSubtitles.title",
    sectionKey: "options.videoSubtitles.subtitlesQueue.title",
  },
  {
    sectionId: "subtitles-request-batch",
    route: "/video-subtitles/subtitles-queue",
    titleKey: "options.videoSubtitles.subtitlesQueue.batchQueueConfig.title",
    descriptionKey: "options.videoSubtitles.subtitlesQueue.batchQueueConfig.description",
    pageKey: "options.videoSubtitles.title",
    sectionKey: "options.videoSubtitles.subtitlesQueue.title",
  },
  {
    sectionId: "subtitles-request-timeout",
    route: "/video-subtitles/subtitles-queue",
    titleKey: "options.videoSubtitles.subtitlesQueue.requestTimeout.title",
    descriptionKey: "options.videoSubtitles.subtitlesQueue.requestTimeout.description",
    pageKey: "options.videoSubtitles.title",
    sectionKey: "options.videoSubtitles.subtitlesQueue.title",
  },
  {
    sectionId: "clear-ai-segmentation-cache",
    route: "/video-subtitles",
    titleKey: "options.videoSubtitles.cache.clearCache.title",
    descriptionKey: "options.videoSubtitles.cache.clearCache.description",
    pageKey: "options.videoSubtitles.title",
    sectionKey: "options.videoSubtitles.cache.title",
  },

  // Difficult words page
  {
    sectionId: "difficult-words-lookup-action",
    route: "/difficult-words",
    titleKey: "options.difficultWords.lookupAction.title",
    descriptionKey: "options.difficultWords.lookupAction.description",
    pageKey: "options.difficultWords.title",
    sectionKey: "options.difficultWords.usage.title",
  },
  {
    sectionId: "difficult-words-levels",
    route: "/difficult-words",
    titleKey: "options.difficultWords.levels.title",
    descriptionKey: "options.difficultWords.levels.description",
    pageKey: "options.difficultWords.title",
  },

  // Text to Speech page
  {
    sectionId: "tts-read-frog-voice",
    route: "/tts",
    titleKey: "options.tts.voice.readFrog.title",
    pageKey: "options.tts.title",
    sectionKey: "options.tts.voice.title",
  },
  {
    sectionId: "language-voice",
    route: "/tts",
    titleKey: "options.tts.voice.language.title",
    descriptionKey: "options.tts.voice.language.description",
    pageKey: "options.tts.title",
    sectionKey: "options.tts.voice.title",
  },
  {
    sectionId: "tts-voice",
    route: "/tts",
    titleKey: "options.tts.voice.fallback.title",
    descriptionKey: "options.tts.voice.fallback.description",
    pageKey: "options.tts.title",
    sectionKey: "options.tts.voice.title",
  },
  {
    sectionId: "tts-rate",
    route: "/tts",
    titleKey: "options.tts.speech.rate.title",
    descriptionKey: "options.tts.speech.rate.description",
    pageKey: "options.tts.title",
    sectionKey: "options.tts.speech.title",
  },
  {
    sectionId: "tts-pitch",
    route: "/tts",
    titleKey: "options.tts.speech.pitch.title",
    descriptionKey: "options.tts.speech.pitch.description",
    pageKey: "options.tts.title",
    sectionKey: "options.tts.speech.title",
  },
  {
    sectionId: "tts-volume",
    route: "/tts",
    titleKey: "options.tts.speech.volume.title",
    descriptionKey: "options.tts.speech.volume.description",
    pageKey: "options.tts.title",
    sectionKey: "options.tts.speech.title",
  },

  // Chat page
  {
    sectionId: "chat-tools",
    route: "/chat",
    gate: "sidePanel",
    titleKey: "options.chat.tools.title",
    descriptionKey: "options.chat.tools.description",
    pageKey: "options.chat.title",
  },

  // Help & Community page
  {
    sectionId: "help",
    route: "/help-and-community",
    titleKey: "options.helpAndCommunity.help.title",
    pageKey: "options.helpAndCommunity.title",
  },
  {
    sectionId: "troubleshooting",
    route: "/help-and-community",
    titleKey: "options.helpAndCommunity.troubleshooting.title",
    pageKey: "options.helpAndCommunity.title",
  },
  {
    sectionId: "community",
    route: "/help-and-community",
    titleKey: "options.helpAndCommunity.community.title",
    pageKey: "options.helpAndCommunity.title",
  },
] satisfies SearchItemDefinition[]

/** Each page by its name in the sidebar, unless one of its settings is already named that. */
const PAGE_ITEMS = SIDEBAR_PAGES.filter(
  (page) => !SETTING_ITEMS.some((item) => item.titleKey === page.titleKey),
).map((page): SearchItemDefinition => ({
  route: page.path,
  titleKey: page.titleKey,
  pageKey: page.titleKey,
  gate: PAGE_GATES[page.path],
}))

export const SEARCH_ITEMS: SearchItem[] = [...PAGE_ITEMS, ...SETTING_ITEMS]
