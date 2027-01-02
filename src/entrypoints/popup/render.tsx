import "@/utils/zod-config"
import type { PopupHost } from "./host/types"
import type { Config } from "@/types/config/config"
import type { ThemeMode } from "@/types/config/theme"
import type { PopupModeSwitch } from "@/utils/experiments/popup-mode-switch"
import type { MangaTabState } from "@/utils/manga/protocol"
import { QueryClientProvider } from "@tanstack/react-query"
import { Provider as JotaiProvider } from "jotai"
import { useHydrateAtoms } from "jotai/utils"
import * as React from "react"
import { ThemeProvider } from "@/components/providers/theme-provider"
import { RecoveryBoundary } from "@/components/recovery/recovery-boundary"
import { AnchoredToastProvider, ToastProvider } from "@/components/ui/base-ui/toast"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { configAtom } from "@/utils/atoms/config"
import { lastMangaAccessAtom } from "@/utils/atoms/manga-access"
import { baseThemeModeAtom } from "@/utils/atoms/theme"
import { initI18n } from "@/utils/i18n"
import { LocaleBoundary } from "@/utils/i18n/locale-boundary"
import { renderPersistentReactRoot } from "@/utils/react-root"
import { cn } from "@/utils/styles/utils"
import { queryClient } from "@/utils/tanstack-query"
import App from "./app"
import { isCurrentSiteInPatternsAtom, isPageTranslatedAtom } from "./atoms/auto-translate"
import { isIgnoreTabAtom } from "./atoms/ignore"
import { mangaTabAtom } from "./atoms/manga"
import { popupModeSwitchAtom } from "./atoms/popup-mode-switch"
import { isCurrentSiteInBlacklistAtom, isCurrentSiteInWhitelistAtom } from "./atoms/site-control"
import { setPopupHost } from "./host"
import { readPopupStartupState } from "./startup"
import "@fontsource-variable/inter/index.css"
import "@/assets/styles/text-small.css"
import "@/assets/styles/theme.css"

function HydrateAtoms({
  initialValues,
  children,
}: {
  initialValues: [
    [typeof configAtom, Config],
    [typeof isPageTranslatedAtom, boolean],
    [typeof isCurrentSiteInPatternsAtom, boolean],
    [typeof isIgnoreTabAtom, boolean],
    [typeof isCurrentSiteInWhitelistAtom, boolean],
    [typeof isCurrentSiteInBlacklistAtom, boolean],
    [typeof baseThemeModeAtom, ThemeMode],
    [typeof popupModeSwitchAtom, PopupModeSwitch | null],
    [typeof mangaTabAtom, MangaTabState],
    [typeof lastMangaAccessAtom, boolean],
  ]
  children: React.ReactNode
}) {
  useHydrateAtoms(initialValues)
  return children
}

/** Renders the popup in its page, the toolbar's or the one in a page, which `host` says. */
export async function renderPopup(host: PopupHost): Promise<HTMLElement> {
  setPopupHost(host)
  const root = document.getElementById("root")!
  // In a page, the popup fills its frame there, which is 320 wide: less where a page too short
  // for the popup leaves the frame a scrollbar. A phone shows the toolbar's popup as wide as its
  // screen, or nearly (Edge).
  root.className = cn(
    "bg-background text-base antialiased",
    host.kind === "page" ? "w-full" : "w-[320px] touch:w-full touch:min-w-[min(320px,100vw)]",
  )

  const {
    config,
    themeMode,
    isPageTranslated,
    isInPatterns,
    isIgnoreTab,
    isInWhitelist,
    isInBlacklist,
    popupModeSwitch,
    mangaTab,
    mangaAllowed,
  } = await readPopupStartupState()

  await initI18n(config.uiLanguage)

  // Chrome shows the popup at this page's load event, and an image that starts
  // loading before it holds the event until the image finishes. A signed-in
  // avatar on a host the network blocks would keep the popup from showing.
  // These reads usually finish just after load, so this rarely waits.
  if (document.readyState !== "complete") {
    await new Promise((resolve) => window.addEventListener("load", resolve, { once: true }))
  }

  renderPersistentReactRoot(
    root,
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <JotaiProvider>
          <HydrateAtoms
            initialValues={[
              [configAtom, config],
              [isPageTranslatedAtom, isPageTranslated],
              [isCurrentSiteInPatternsAtom, isInPatterns],
              [isIgnoreTabAtom, isIgnoreTab],
              [isCurrentSiteInWhitelistAtom, isInWhitelist],
              [isCurrentSiteInBlacklistAtom, isInBlacklist],
              [baseThemeModeAtom, themeMode],
              [popupModeSwitchAtom, popupModeSwitch],
              [mangaTabAtom, mangaTab],
              [lastMangaAccessAtom, mangaAllowed],
            ]}
          >
            <ThemeProvider>
              <TooltipProvider>
                <LocaleBoundary>
                  <ToastProvider>
                    <AnchoredToastProvider>
                      <RecoveryBoundary>
                        <App />
                      </RecoveryBoundary>
                    </AnchoredToastProvider>
                  </ToastProvider>
                </LocaleBoundary>
              </TooltipProvider>
            </ThemeProvider>
          </HydrateAtoms>
        </JotaiProvider>
      </QueryClientProvider>
    </React.StrictMode>,
  )
  return root
}
