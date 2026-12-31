// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { SettingsSearch } from "../settings-search"

const mockedRouter = vi.hoisted(() => ({
  navigate: vi.fn<(...args: any[]) => any>(),
  location: {
    pathname: "/",
    search: "",
    key: "loc-1",
  },
}))

const mockedSectionScroll = vi.hoisted(() => ({
  buildSectionSearch: vi.fn<(sectionId: string) => string>(
    (sectionId: string) => `?section=${sectionId}`,
  ),
  getSectionIdFromSearch: vi.fn<(search: string) => string | null>(() => null),
  scrollToSectionWhenReady: vi
    .fn<(sectionId: string) => Promise<boolean>>()
    .mockResolvedValue(true),
}))

// None is in beta now: one stands in for a feature in testing, unless `none`.
const mockedBetaFeatures = vi.hoisted(() => ({ none: false }))
vi.mock("@/utils/beta-features", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/utils/beta-features")>()
  const feature = {
    id: "someFeature",
    sectionId: "beta-feature-someFeature",
    titleKey: "beta-some-feature-title",
    descriptionKey: "beta-some-feature-description",
  } as unknown as import("@/utils/beta-features").BetaFeatureDefinition
  return {
    ...actual,
    getBetaFeatureById: (id: string) =>
      !mockedBetaFeatures.none && id === "someFeature" ? feature : undefined,
  }
})

const mangaAccess = vi.hoisted(() => ({ allowed: false }))
vi.mock("@/hooks/use-manga-access", () => ({ useMangaAccess: () => mangaAccess }))

vi.mock("../../pages/advanced/simple-mode/links", () => ({
  buildTurnOnLink: () => undefined,
}))

vi.mock("#imports", () => ({
  i18n: {
    t: (key: string) => key,
  },
}))

vi.mock("react-router", async () => {
  const actual = await vi.importActual<typeof import("react-router")>("react-router")
  return {
    ...actual,
    useNavigate: () => mockedRouter.navigate,
    useLocation: () => mockedRouter.location,
  }
})

vi.mock("../search-items", () => ({
  SEARCH_ITEMS: [
    {
      sectionId: "feature-providers",
      route: "/",
      titleKey: "feature-providers-title",
      pageKey: "general-page",
    },
    {
      sectionId: "translation-mode",
      route: "/page-translation",
      titleKey: "translation-mode-title",
      pageKey: "translation-page",
    },
    {
      sectionId: "subtitles-ai-quota",
      route: "/usage",
      titleKey: "subtitles-quota-title",
      pageKey: "usage-page",
      feature: "videoSubtitles",
    },
    {
      sectionId: "floating-button-click-action",
      route: "/floating-button",
      gate: "sidePanel",
      feature: "sidePanel",
      titleKey: "click-action-title",
      pageKey: "floating-button-page",
    },
    {
      route: "/manga",
      gate: "manga",
      titleKey: "manga-title",
      pageKey: "manga-title",
    },
    {
      sectionId: "beta-experience",
      route: "/preference",
      titleKey: "beta-experience-title",
      pageKey: "preference-page",
    },
    {
      sectionId: "beta-feature-someFeature",
      route: "/preference",
      betaFeatureId: "someFeature",
      titleKey: "beta-some-feature-title",
      pageKey: "preference-page",
    },
  ],
}))

vi.mock("../section-scroll", () => ({
  buildSectionSearch: mockedSectionScroll.buildSectionSearch,
  getSectionIdFromSearch: mockedSectionScroll.getSectionIdFromSearch,
  scrollToSectionWhenReady: mockedSectionScroll.scrollToSectionWhenReady,
}))

vi.mock("@/components/ui/base-ui/command", () => ({
  CommandDialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Command: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CommandInput: (props: React.ComponentProps<"input">) => <input {...props} />,
  CommandList: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CommandEmpty: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CommandGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CommandItem: ({ children, onSelect }: { children: React.ReactNode; onSelect?: () => void }) => (
    <button type="button" onClick={() => onSelect?.()}>
      {children}
    </button>
  ),
}))

function renderSettingsSearch() {
  const store = createStore()
  store.set(configAtom, DEFAULT_CONFIG)
  return render(
    <Provider store={store}>
      <SettingsSearch />
    </Provider>,
  )
}

describe("settings search navigation", () => {
  beforeEach(() => {
    mockedRouter.navigate.mockReset()
    mockedRouter.location.pathname = "/"
    mockedRouter.location.search = ""
    mockedRouter.location.key = "loc-1"

    mockedSectionScroll.buildSectionSearch.mockClear()
    mockedSectionScroll.buildSectionSearch.mockImplementation(
      (sectionId: string) => `?section=${sectionId}`,
    )
    mockedSectionScroll.getSectionIdFromSearch.mockReset()
    mockedSectionScroll.getSectionIdFromSearch.mockReturnValue(null)
    mockedSectionScroll.scrollToSectionWhenReady.mockReset()
    mockedSectionScroll.scrollToSectionWhenReady.mockResolvedValue(true)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    mockedBetaFeatures.none = false
    mangaAccess.allowed = false
  })

  it.each(["chrome", "edge", "firefox", "safari"])(
    "finds the floating button's click action in %s, whose side panel a click in the page opens",
    (target) => {
      vi.stubEnv("BROWSER", target)
      renderSettingsSearch()

      expect(screen.getByRole("button", { name: "click-action-title" })).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "beta-experience-title" })).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "beta-some-feature-title" })).toBeInTheDocument()
    },
  )

  it("leaves the frog's click action out on a phone, which has no side panel", () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Firefox/146.0",
    })
    renderSettingsSearch()

    expect(screen.queryByRole("button", { name: "click-action-title" })).toBeNull()
    expect(screen.getByRole("button", { name: "beta-experience-title" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "translation-mode-title" })).toBeInTheDocument()
  })

  it("finds manga's settings only for an account the server lets use manga translation", () => {
    const { unmount } = renderSettingsSearch()
    expect(screen.queryByRole("button", { name: "manga-title" })).toBeNull()
    unmount()

    mangaAccess.allowed = true
    renderSettingsSearch()
    expect(screen.getByRole("button", { name: "manga-title" })).toBeInTheDocument()
  })

  // The section shows with nothing in testing, saying so; only the feature's own row goes.
  it("finds the beta section, without a feature's row, when no beta feature is available", () => {
    mockedBetaFeatures.none = true
    renderSettingsSearch()

    expect(screen.getByRole("button", { name: "beta-experience-title" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "beta-some-feature-title" })).toBeNull()
  })

  it("scrolls directly when current location already matches route and section", () => {
    mockedRouter.location.pathname = "/page-translation"
    mockedRouter.location.search = "?section=translation-mode"

    renderSettingsSearch()

    fireEvent.click(screen.getByRole("button", { name: "translation-mode-title" }))

    expect(mockedRouter.navigate).not.toHaveBeenCalled()
    expect(mockedSectionScroll.scrollToSectionWhenReady).toHaveBeenCalledWith("translation-mode")
  })
})
