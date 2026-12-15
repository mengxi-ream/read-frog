import type { GeneratedI18nStructure } from "#i18n"
import type { BetaFeatureId } from "@/types/config/beta-experience"
import type { FeatureTag } from "@/utils/features"
import { BETA_FEATURES } from "@/utils/beta-features"
import {
  CUSTOM_ACTION_LAYOUT_SECTION_ID,
  CUSTOM_ACTION_NOTEBASE_SECTION_ID,
  SIMPLE_MODE_SECTION_ID,
  SITE_INTROS_SECTION_ID,
} from "@/utils/navigation"

type I18nKey = keyof GeneratedI18nStructure

export interface SearchItem {
  sectionId: string
  route: string
  titleKey: string
  descriptionKey?: string
  pageKey: string
  /**
   * The feature a section belongs to when its page does not, so simple mode takes it away
   * with that feature, like the feature's pages: choosing it lands on the feature's switch.
   */
  feature?: FeatureTag
  /**
   * Found only while its section is shown. difficultWords: while the feature is open to the
   * account (in testing, its page is hidden too). sidePanel: while the side panel beta feature
   * is enabled in a browser with a side panel. betaFeatures: while at least one beta feature is
   * available in this browser. pdfViewerButton: in browsers whose own PDF viewer can show the button.
   */
  gate?: "difficultWords" | "sidePanel" | "betaFeatures" | "pdfViewerButton"
  /** Present on per-feature beta rows so availability follows the registry. */
  betaFeatureId?: BetaFeatureId
}

type SearchItemDefinition = Omit<SearchItem, "titleKey" | "descriptionKey" | "pageKey"> & {
  titleKey: I18nKey
  descriptionKey?: I18nKey
  pageKey: I18nKey
}

export const SEARCH_ITEMS: SearchItem[] = [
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
    sectionId: "analytics",
    route: "/advanced/other-settings",
    titleKey: "options.advanced.otherSettings.userExperience.analytics.title",
    descriptionKey: "options.advanced.otherSettings.userExperience.analytics.description",
    pageKey: "options.advanced.otherSettings.title",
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
  // Preference page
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
  },
  {
    sectionId: "translation-target-language",
    route: "/preference",
    titleKey: "options.preference.translationLanguage.targetCode.title",
    descriptionKey: "options.preference.translationLanguage.targetCode.description",
    pageKey: "options.preference.title",
  },
  {
    // Its own page, drilled into from the Preference page's Extension activation section.
    sectionId: "site-control-mode",
    route: "/preference/extension-activation",
    titleKey: "options.preference.extensionActivation.mode.title",
    descriptionKey: "options.preference.extensionActivation.mode.description",
    pageKey: "options.preference.title",
  },
  {
    sectionId: "google-drive-sync",
    route: "/preference",
    titleKey: "options.preference.config.googleDrive.title",
    descriptionKey: "options.preference.config.googleDrive.description",
    pageKey: "options.preference.title",
  },
  {
    sectionId: "manual-config-sync",
    route: "/preference",
    titleKey: "options.preference.config.manualSync.title",
    descriptionKey: "options.preference.config.manualSync.description",
    pageKey: "options.preference.title",
  },
  {
    // Its own page, drilled into from the Preference page's Config section.
    sectionId: "config-backup",
    route: "/preference/config-backup",
    titleKey: "options.preference.config.backup.title",
    descriptionKey: "options.preference.config.backup.description",
    pageKey: "options.preference.title",
  },
  {
    sectionId: "reset-config",
    route: "/preference",
    titleKey: "options.preference.config.reset.title",
    descriptionKey: "options.preference.config.reset.description",
    pageKey: "options.preference.title",
  },
  {
    sectionId: "beta-experience",
    route: "/preference",
    gate: "betaFeatures",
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
    gate: "difficultWords",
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
    sectionId: "translation-hub-shortcut",
    route: "/preference/shortcuts",
    titleKey: "options.shortcuts.translationHub.title",
    descriptionKey: "options.shortcuts.translationHub.description",
    pageKey: "options.shortcuts.title",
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

  // Translation page
  {
    sectionId: "translation-mode",
    route: "/page-translation",
    titleKey: "options.translation.preference.translationMode.title",
    descriptionKey: "options.translation.preference.translationMode.description",
    pageKey: "options.translation.title",
  },
  {
    sectionId: "translate-range",
    route: "/page-translation",
    titleKey: "options.translation.preference.translateRange.title",
    descriptionKey: "options.translation.preference.translateRange.description",
    pageKey: "options.translation.title",
  },
  {
    sectionId: "translate-title",
    route: "/page-translation",
    titleKey: "options.translation.preference.translateTitle.title",
    descriptionKey: "options.translation.preference.translateTitle.description",
    pageKey: "options.translation.title",
  },
  {
    // Titled with the section, so the row that reads "Enable" is still findable on its own.
    sectionId: "hover-translation",
    route: "/page-translation",
    titleKey: "options.translation.hoverTranslation.title",
    descriptionKey: "options.translation.hoverTranslation.enable.description",
    pageKey: "options.translation.title",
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
  },
  {
    // Its own page, drilled into from the Translation control section.
    sectionId: "never-auto-translate-website",
    route: "/page-translation/translation-control/never-auto-translate-websites",
    titleKey: "options.translation.translationControl.neverAutoTranslateWebsite.title",
    descriptionKey: "options.translation.translationControl.neverAutoTranslateWebsite.description",
    pageKey: "options.translation.title",
  },
  {
    // On the Translation control page, drilled into from the Translation page.
    sectionId: "auto-translate-languages",
    route: "/page-translation/translation-control",
    titleKey: "options.translation.translationControl.autoTranslateLanguages.title",
    descriptionKey: "options.translation.translationControl.autoTranslateLanguages.description",
    pageKey: "options.translation.title",
  },
  {
    sectionId: "skip-languages",
    route: "/page-translation/translation-control",
    titleKey: "options.translation.translationControl.skipLanguages.title",
    descriptionKey: "options.translation.translationControl.skipLanguages.description",
    pageKey: "options.translation.title",
  },
  {
    // On the Translation queue page, drilled into from the Translation page.
    sectionId: "request-rate",
    route: "/page-translation/translation-queue",
    titleKey: "options.translation.translationQueue.requestQueueConfig.title",
    pageKey: "options.translation.title",
  },
  {
    sectionId: "request-batch",
    route: "/page-translation/translation-queue",
    titleKey: "options.translation.translationQueue.batchQueueConfig.title",
    descriptionKey: "options.translation.translationQueue.batchQueueConfig.description",
    pageKey: "options.translation.title",
  },
  {
    sectionId: "request-timeout",
    route: "/page-translation/translation-queue",
    titleKey: "options.translation.translationQueue.requestTimeout.title",
    descriptionKey: "options.translation.translationQueue.requestTimeout.description",
    pageKey: "options.translation.title",
  },
  {
    sectionId: "preload-config",
    route: "/page-translation/translation-queue",
    titleKey: "options.translation.translationQueue.preloadConfig.title",
    descriptionKey: "options.translation.translationQueue.preloadConfig.description",
    pageKey: "options.translation.title",
  },
  {
    sectionId: "small-paragraph-filter",
    route: "/page-translation/translation-control",
    titleKey: "options.translation.translationControl.smallParagraphFilter.title",
    descriptionKey: "options.translation.translationControl.smallParagraphFilter.description",
    pageKey: "options.translation.title",
  },
  {
    sectionId: "clear-cache",
    route: "/page-translation",
    titleKey: "options.translation.cache.clearCache.title",
    descriptionKey: "options.translation.cache.clearCache.description",
    pageKey: "options.translation.title",
  },
  {
    // Its own page, drilled into from the Translation control section.
    sectionId: "site-rules-user-rules",
    route: "/page-translation/translation-control/site-rules",
    titleKey: "options.siteRules.userRules.title",
    descriptionKey: "options.siteRules.userRules.description",
    pageKey: "options.translation.title",
  },
  {
    sectionId: "site-rules-built-in",
    route: "/page-translation/translation-control/site-rules",
    titleKey: "options.siteRules.builtIn.title",
    descriptionKey: "options.siteRules.builtIn.description",
    pageKey: "options.translation.title",
  },

  // PDF page
  {
    sectionId: "pdf-translate",
    route: "/pdf",
    titleKey: "options.pdf.translate.title",
    descriptionKey: "options.pdf.translate.description",
    pageKey: "options.pdf.title",
  },
  {
    sectionId: "pdf-read",
    route: "/pdf",
    titleKey: "options.pdf.read.title",
    descriptionKey: "options.pdf.read.description",
    pageKey: "options.pdf.title",
  },
  {
    sectionId: "pdf-viewer-button",
    route: "/pdf",
    gate: "pdfViewerButton",
    titleKey: "options.pdf.read.viewerButton.title",
    descriptionKey: "options.pdf.read.viewerButton.description",
    pageKey: "options.pdf.title",
  },

  // Ebooks page
  {
    sectionId: "ebook-library",
    route: "/ebooks",
    titleKey: "options.ebooks.library.title",
    descriptionKey: "options.ebooks.pageDescription",
    pageKey: "options.ebooks.title",
  },
  {
    sectionId: "ebook-translation",
    route: "/ebooks",
    titleKey: "options.ebooks.translation.title",
    descriptionKey: "options.ebooks.translation.description",
    pageKey: "options.ebooks.title",
  },

  // Notebase page
  {
    sectionId: "notebase-review",
    route: "/notebase",
    titleKey: "options.notebase.review.title",
    descriptionKey: "options.notebase.pageDescription",
    pageKey: "options.notebase.title",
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

  // Floating Button page
  {
    sectionId: "floating-button-visible",
    route: "/floating-button",
    titleKey: "options.floatingButton.display.visible.title",
    descriptionKey: "options.floatingButton.display.visible.description",
    pageKey: "options.floatingButton.title",
  },
  {
    sectionId: "floating-button-side",
    route: "/floating-button",
    titleKey: "options.floatingButton.display.side.title",
    descriptionKey: "options.floatingButton.display.side.description",
    pageKey: "options.floatingButton.title",
  },
  {
    sectionId: "floating-button-disabled-sites",
    route: "/floating-button",
    titleKey: "options.floatingButton.display.disabledSites.title",
    descriptionKey: "options.floatingButton.display.disabledSites.description",
    pageKey: "options.floatingButton.title",
  },
  {
    sectionId: "floating-button-click-action",
    route: "/floating-button",
    gate: "sidePanel",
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
  },
  {
    sectionId: "selection-toolbar-placement",
    route: "/selection-toolbar",
    titleKey: "options.selectionToolbar.display.placement.title",
    descriptionKey: "options.selectionToolbar.display.placement.description",
    pageKey: "options.selectionToolbar.title",
  },
  {
    sectionId: "selection-toolbar-opacity",
    route: "/selection-toolbar",
    titleKey: "options.selectionToolbar.display.opacity.title",
    descriptionKey: "options.selectionToolbar.display.opacity.description",
    pageKey: "options.selectionToolbar.title",
  },
  {
    sectionId: "selection-toolbar-disabled-sites",
    route: "/selection-toolbar",
    titleKey: "options.selectionToolbar.display.disabledSites.title",
    descriptionKey: "options.selectionToolbar.display.disabledSites.description",
    pageKey: "options.selectionToolbar.title",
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
  },
  {
    sectionId: "subtitles-ai-segmentation",
    route: "/video-subtitles",
    titleKey: "options.videoSubtitles.preference.aiSegmentation.title",
    descriptionKey: "options.videoSubtitles.preference.aiSegmentation.description",
    pageKey: "options.videoSubtitles.title",
  },
  {
    sectionId: "subtitles-pause-on-hover",
    route: "/video-subtitles",
    titleKey: "options.videoSubtitles.preference.pauseOnHover.title",
    descriptionKey: "options.videoSubtitles.preference.pauseOnHover.description",
    pageKey: "options.videoSubtitles.title",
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
  },
  {
    sectionId: "subtitles-request-batch",
    route: "/video-subtitles/subtitles-queue",
    titleKey: "options.videoSubtitles.subtitlesQueue.batchQueueConfig.title",
    descriptionKey: "options.videoSubtitles.subtitlesQueue.batchQueueConfig.description",
    pageKey: "options.videoSubtitles.title",
  },
  {
    sectionId: "subtitles-request-timeout",
    route: "/video-subtitles/subtitles-queue",
    titleKey: "options.videoSubtitles.subtitlesQueue.requestTimeout.title",
    descriptionKey: "options.videoSubtitles.subtitlesQueue.requestTimeout.description",
    pageKey: "options.videoSubtitles.title",
  },
  {
    sectionId: "clear-ai-segmentation-cache",
    route: "/video-subtitles",
    titleKey: "options.videoSubtitles.cache.clearCache.title",
    descriptionKey: "options.videoSubtitles.cache.clearCache.description",
    pageKey: "options.videoSubtitles.title",
  },

  // Difficult words page
  {
    sectionId: "difficult-words-enable",
    route: "/difficult-words",
    titleKey: "options.difficultWords.enable.title",
    descriptionKey: "options.difficultWords.enable.description",
    pageKey: "options.difficultWords.title",
    gate: "difficultWords",
  },
  {
    sectionId: "difficult-words-lookup-action",
    route: "/difficult-words",
    titleKey: "options.difficultWords.lookupAction.title",
    descriptionKey: "options.difficultWords.lookupAction.description",
    pageKey: "options.difficultWords.title",
    gate: "difficultWords",
  },
  {
    sectionId: "difficult-words-levels",
    route: "/difficult-words",
    titleKey: "options.difficultWords.levels.title",
    descriptionKey: "options.difficultWords.levels.description",
    pageKey: "options.difficultWords.title",
    gate: "difficultWords",
  },

  // Text to Speech page
  {
    sectionId: "tts-read-frog-voice",
    route: "/tts",
    titleKey: "options.tts.voice.readFrog.title",
    pageKey: "options.tts.title",
  },
  {
    sectionId: "language-voice",
    route: "/tts",
    titleKey: "options.tts.voice.language.title",
    descriptionKey: "options.tts.voice.language.description",
    pageKey: "options.tts.title",
  },
  {
    sectionId: "tts-voice",
    route: "/tts",
    titleKey: "options.tts.voice.fallback.title",
    descriptionKey: "options.tts.voice.fallback.description",
    pageKey: "options.tts.title",
  },
  {
    sectionId: "tts-rate",
    route: "/tts",
    titleKey: "options.tts.speech.rate.title",
    descriptionKey: "options.tts.speech.rate.description",
    pageKey: "options.tts.title",
  },
  {
    sectionId: "tts-pitch",
    route: "/tts",
    titleKey: "options.tts.speech.pitch.title",
    descriptionKey: "options.tts.speech.pitch.description",
    pageKey: "options.tts.title",
  },
  {
    sectionId: "tts-volume",
    route: "/tts",
    titleKey: "options.tts.speech.volume.title",
    descriptionKey: "options.tts.speech.volume.description",
    pageKey: "options.tts.title",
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
] satisfies SearchItemDefinition[]
