import type { ContentScriptContext } from "#imports"
import type { Config } from "@/types/config/config"
import type { ThemeMode } from "@/types/config/theme"
import { QueryClientProvider } from "@tanstack/react-query"
import { kebabCase } from "case-anything"
import { Provider as JotaiProvider } from "jotai/react"
import { useHydrateAtoms } from "jotai/utils"
import { lazy, Suspense } from "react"
import ReactDOM from "react-dom/client"
import { createShadowRootUi } from "#imports"
import { ThemeProvider } from "@/components/providers/theme-provider"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { configAtom } from "@/utils/atoms/config"
import { baseThemeModeAtom } from "@/utils/atoms/theme"
import { getLocalConfig } from "@/utils/config/storage"
import { APP_NAME } from "@/utils/constants/app"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { SIDE_UI_CSS } from "@/utils/content-ui-css"
import { initI18n } from "@/utils/i18n"
import { LocaleBoundary } from "@/utils/i18n/locale-boundary"
import { protectSelectAllShadowRoot } from "@/utils/select-all"
import { insertShadowRootUIWrapperInto, keepShadowHostRendered } from "@/utils/shadow-root"
import { isSiteEnabled } from "@/utils/site-control"
import { mirrorDynamicStyles, protectInternalStyles } from "@/utils/styles"
import { queryClient } from "@/utils/tanstack-query"
import { getLocalThemeMode } from "@/utils/theme"
import App from "./app"
import { store } from "./atoms"
import { bindInPagePanel } from "./in-page-panel"
import { getMangaController } from "./manga/controller"

const ReactQueryDevtools = import.meta.env.DEV
  ? lazy(() =>
      import("@tanstack/react-query-devtools").then((m) => ({ default: m.ReactQueryDevtools })),
    )
  : null

function HydrateAtoms({
  initialValues,
  children,
}: {
  initialValues: [[typeof configAtom, Config], [typeof baseThemeModeAtom, ThemeMode]]
  children: React.ReactNode
}) {
  useHydrateAtoms(initialValues)
  return children
}

// eslint-disable-next-line import/no-mutable-exports
export let shadowWrapper: HTMLElement | null = null

// The floating button and side panel. Runs inside the shared content runtime,
// which the loader content script imports (see entrypoints/content-runtime).
export async function runSideContent(ctx: ContentScriptContext) {
  const config = (await getLocalConfig()) ?? DEFAULT_CONFIG

  // Check global site control
  if (!isSiteEnabled(window.location.href, config)) {
    return
  }
  bindInPagePanel(ctx)

  await initI18n(config.uiLanguage)

  const themeMode = await getLocalThemeMode()

  const ui = await createShadowRootUi(ctx, {
    name: kebabCase(APP_NAME),
    position: "overlay",
    anchor: "body",
    append: "last",
    css: SIDE_UI_CSS,
    onMount: (container, shadow, shadowHost) => {
      // Store shadow root reference
      const wrapper = insertShadowRootUIWrapperInto(container, shadowHost)
      shadowWrapper = wrapper

      mirrorDynamicStyles("#_goober", shadow)
      // mirrorDynamicStyles(
      //   "style[type='text/css']",
      //   shadow,
      //   ".with-scroll-bars-hidden22"
      // );

      // Protect internal style elements from being removed
      protectInternalStyles()

      protectSelectAllShadowRoot(shadowHost, wrapper)

      // Translation state is now synced automatically via enablePageTranslationAtom
      // which uses session storage with the createTabSessionAtom pattern

      const root = ReactDOM.createRoot(wrapper)
      root.render(
        <QueryClientProvider client={queryClient}>
          <JotaiProvider store={store}>
            <HydrateAtoms
              initialValues={[
                [configAtom, config],
                [baseThemeModeAtom, themeMode],
              ]}
            >
              <ThemeProvider container={wrapper}>
                <TooltipProvider>
                  <LocaleBoundary>
                    <App portalContainer={wrapper} />
                  </LocaleBoundary>
                </TooltipProvider>
              </ThemeProvider>
            </HydrateAtoms>
          </JotaiProvider>
          {ReactQueryDevtools && (
            <Suspense>
              <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-right" />
            </Suspense>
          )}
        </QueryClientProvider>,
      )
      return { root, wrapper }
    },
    onRemove: (elements) => {
      elements?.root.unmount()
      elements?.wrapper.remove()
      shadowWrapper = null
    },
  })

  ui.mount()
  ctx.onInvalidated(keepShadowHostRendered(ui.shadowHost))
  ctx.onInvalidated(() => getMangaController().dispose())
}
