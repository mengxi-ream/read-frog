import type { GeneratedI18nStructure } from "#i18n"
import type { FeatureTag } from "@/utils/features"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"

/**
 * Every options page. A page with a `titleKey` has an entry in the sidebar named by it, and the
 * settings search finds the page by that name. A page tagged with a `feature` belongs to it, so
 * simple mode takes it away with the feature: it leaves the sidebar, and opening it lands on the
 * feature's switch instead. Untagged pages, like the API providers or Custom AI Actions that
 * several features share, are always there.
 *
 * Page Translation's pages are untagged for that reason: selection translation, input
 * translation and the Translation Hub use its prompts, its translation queue and the cache it
 * clears, so they stay while Page Translation is off.
 *
 * A `desktopOnly` page sets what a phone or tablet can't use. There it is in neither the sidebar
 * nor the search, and a link to it lands on Preferences.
 */
export const ROUTE_DEFS = [
  { path: "/" },
  { path: "/usage", titleKey: "options.usage.title" },
  { path: "/preference", titleKey: "options.preference.title" },
  // Shortcuts moved into Preference; this path only exists so links made before that change still
  // land on it.
  { path: "/shortcuts" },
  { path: "/api-providers", titleKey: "options.apiProviders.title" },
  { path: "/custom-actions", titleKey: "options.selectionToolbar.customActions.title" },
  { path: "/page-translation", titleKey: "options.translation.title" },
  { path: "/video-subtitles", feature: "videoSubtitles", titleKey: "options.videoSubtitles.title" },
  // Only an account the server lets use manga translation sees it, in the sidebar and in the
  // search; the page sends anyone else home.
  { path: "/manga", feature: "manga", titleKey: "options.manga.title" },
  { path: "/floating-button", feature: "floatingButton", titleKey: "options.floatingButton.title" },
  {
    path: "/selection-toolbar",
    feature: "selectionToolbar",
    titleKey: "options.selectionToolbar.title",
  },
  {
    path: "/context-menu",
    feature: "contextMenu",
    desktopOnly: true,
    titleKey: "options.contextMenu.title",
  },
  {
    path: "/input-translation",
    feature: "inputTranslation",
    titleKey: "options.inputTranslation.title",
  },
  {
    path: "/file-translation",
    feature: "fileTranslation",
    titleKey: "options.fileTranslation.title",
  },
  // PDFs and Ebooks were pages of their own before they shared File Translation; these paths only
  // exist so links made before that change still land on it.
  { path: "/pdf", feature: "fileTranslation" },
  { path: "/ebooks", feature: "fileTranslation" },
  { path: "/tts", titleKey: "options.tts.title" },
  // Chat lives in the side panel.
  { path: "/chat", feature: "sidePanel", titleKey: "options.chat.title" },
  { path: "/notebase", titleKey: "options.notebase.title" },
  { path: "/mcp", titleKey: "options.mcp.title" },
  { path: "/difficult-words", feature: "difficultWords", titleKey: "options.difficultWords.title" },
  // Advanced is a sidebar GROUP with no page of its own; this path only exists
  // so links made before that change still land somewhere.
  { path: "/advanced" },
  { path: "/help-and-community", titleKey: "options.helpAndCommunity.title" },
  // Only a yearly member who can gift friends sees it; the page sends anyone else home.
  { path: "/gift" },

  // The Advanced group's pages, then detail pages drilled into from a `ConfigNavItem`. The detail
  // pages own no sidebar entry, but route exactly like any other page.
  { path: "/advanced/glossary", feature: "glossary", titleKey: "options.advanced.glossary.title" },
  { path: "/advanced/glossary/:glossaryId", feature: "glossary" },
  { path: "/advanced/site-rules", titleKey: "options.siteRules.title" },
  { path: "/advanced/simple-mode", titleKey: "options.simpleMode.title" },
  { path: "/advanced/other-settings", titleKey: "options.advanced.otherSettings.title" },
  { path: "/preference/config-backup" },
  { path: "/preference/manual-sync" },
  { path: "/preference/extension-activation" },
  { path: "/preference/shortcuts", desktopOnly: true },
  { path: "/page-translation/custom-css" },
  { path: "/page-translation/prompts" },
  { path: "/page-translation/translation-control" },
  { path: "/page-translation/translation-control/auto-translate-websites" },
  { path: "/page-translation/translation-control/never-auto-translate-websites" },
  // Site rules moved to Advanced, as manga translation goes by them too; this path only exists so
  // links made before that change still land on them.
  { path: "/page-translation/translation-control/site-rules" },
  { path: "/page-translation/translation-queue" },
  { path: "/video-subtitles/sites", feature: "videoSubtitles" },
  { path: "/video-subtitles/style", feature: "videoSubtitles" },
  { path: "/video-subtitles/style/custom-css", feature: "videoSubtitles" },
  { path: "/video-subtitles/prompts", feature: "videoSubtitles" },
  { path: "/video-subtitles/subtitles-queue", feature: "videoSubtitles" },
  { path: "/manga/sites", feature: "manga" },
] as const satisfies readonly {
  path: string
  feature?: FeatureTag
  desktopOnly?: true
  titleKey?: keyof GeneratedI18nStructure
}[]

export type RoutePath = (typeof ROUTE_DEFS)[number]["path"]

type SidebarPage = Extract<(typeof ROUTE_DEFS)[number], { titleKey: string }>

export type SidebarPagePath = SidebarPage["path"]

export const SIDEBAR_PAGES = ROUTE_DEFS.filter((def): def is SidebarPage => "titleKey" in def)

/** The page's name in the sidebar and in the settings search. */
export function getPageTitleKey(path: SidebarPagePath): SidebarPage["titleKey"] {
  return SIDEBAR_PAGES.find((page) => page.path === path)!.titleKey
}

const ROUTE_FEATURES = new Map<string, FeatureTag>(
  ROUTE_DEFS.flatMap((def) => ("feature" in def ? [[def.path, def.feature] as const] : [])),
)

/** The feature a page belongs to, if any. */
export function getRouteFeature(path: RoutePath): FeatureTag | undefined {
  return ROUTE_FEATURES.get(path)
}

const DESKTOP_ONLY_PATHS = new Set<string>(
  ROUTE_DEFS.flatMap((def) => ("desktopOnly" in def ? [def.path] : [])),
)

/** Whether this browser has the page: a phone or tablet goes without the `desktopOnly` ones. */
export function hasPage(path: string): boolean {
  return !DESKTOP_ONLY_PATHS.has(path) || !isPhoneOrTabletBrowser()
}
