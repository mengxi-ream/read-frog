// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { fireEvent, render, screen } from "@testing-library/react"
import { atom, createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { BetaExperienceSection } from ".."

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
}))
// The roadmap link's locale lookup reads the locale list, and the tests have no YAML loader.
vi.mock("@/utils/i18n/resources", () => ({
  resources: {},
  DEFAULT_UI_LOCALE: "en",
  SUPPORTED_UI_LOCALES: ["en"],
}))

// None is in beta now: `standIn` puts one in, as while a feature is in testing.
const betaFeatures = vi.hoisted(() => ({ standIn: false }))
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
    getAvailableBetaFeatures: () =>
      betaFeatures.standIn ? [feature] : actual.getAvailableBetaFeatures(),
  }
})

vi.mock("@/utils/atoms/config", async () => {
  const { DEFAULT_CONFIG: defaultConfig } = await import("@/utils/constants/config")
  const mockConfigAtom = atom<Config>(structuredClone(defaultConfig))
  const betaExperienceAtom = atom(
    (get) => get(mockConfigAtom).betaExperience,
    (get, set, patch: Partial<Config["betaExperience"]>) => {
      const config = get(mockConfigAtom)
      set(mockConfigAtom, {
        ...config,
        betaExperience: { ...config.betaExperience, ...patch },
      })
    },
  )

  return {
    configAtom: mockConfigAtom,
    configFieldsAtomMap: {
      betaExperience: betaExperienceAtom,
      uiLanguage: atom((get) => get(mockConfigAtom).uiLanguage),
    },
  }
})

function renderBetaExperienceSection() {
  const store = createStore()
  store.set(configAtom, structuredClone(DEFAULT_CONFIG))

  return {
    store,
    ...render(
      <Provider store={store}>
        <BetaExperienceSection />
      </Provider>,
    ),
  }
}

describe("BetaExperienceSection", () => {
  afterEach(() => {
    betaFeatures.standIn = false
  })

  it("renders each beta feature's switch and updates config", () => {
    betaFeatures.standIn = true
    const { store } = renderBetaExperienceSection()

    expect(
      screen.getByRole("heading", { name: "options.preference.betaExperience.title" }),
    ).toBeInTheDocument()
    const toggle = screen.getByRole("switch", { name: "beta-some-feature-title" })
    expect(toggle).toHaveAttribute("aria-checked", "false")

    fireEvent.click(toggle)

    expect((store.get(configAtom).betaExperience as Record<string, unknown>).someFeature).toBe(true)
    expect(toggle).toHaveAttribute("aria-checked", "true")
  })

  it("says nothing is in beta, with a link to the roadmap: cloud sync, the side panel and the toolkit all left it", () => {
    renderBetaExperienceSection()

    expect(
      screen.getByRole("heading", { name: "options.preference.betaExperience.title" }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("heading", { name: "options.preference.betaExperience.empty.title" }),
    ).toBeInTheDocument()
    expect(screen.queryByRole("switch")).not.toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "options.helpAndCommunity.roadmap.title" }),
    ).toHaveAttribute("href", expect.stringMatching(/\/roadmap$/))
  })
})
