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

// No beta feature left, as once every one has graduated.
const betaFeatures = vi.hoisted(() => ({ none: false }))
vi.mock("@/utils/beta-features", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/utils/beta-features")>()
  return {
    ...actual,
    getAvailableBetaFeatures: () => (betaFeatures.none ? [] : actual.getAvailableBetaFeatures()),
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
    },
  }
})

function renderBetaExperienceSection(sidePanel = false) {
  const store = createStore()
  store.set(configAtom, {
    ...structuredClone(DEFAULT_CONFIG),
    betaExperience: { ...DEFAULT_CONFIG.betaExperience, sidePanel },
  })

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
    vi.unstubAllEnvs()
    betaFeatures.none = false
  })

  it("renders the beta section with the side panel toggle and updates config", () => {
    vi.stubEnv("BROWSER", "chrome")
    const { store } = renderBetaExperienceSection(false)

    expect(
      screen.getByRole("heading", { name: "options.preference.betaExperience.title" }),
    ).toBeInTheDocument()
    const toggle = screen.getByRole("switch", {
      name: "options.preference.betaExperience.features.sidePanel.title",
    })
    expect(toggle).toHaveAttribute("aria-checked", "false")

    fireEvent.click(toggle)

    expect(store.get(configAtom).betaExperience.sidePanel).toBe(true)
    expect(toggle).toHaveAttribute("aria-checked", "true")
  })

  it("leaves the side panel out in Safari, which has cloud sync all the same", () => {
    vi.stubEnv("BROWSER", "safari")
    renderBetaExperienceSection(false)

    expect(
      screen.queryByRole("switch", {
        name: "options.preference.betaExperience.features.sidePanel.title",
      }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole("switch", {
        name: "options.preference.betaExperience.features.cloudSync.title",
      }),
    ).toBeInTheDocument()
  })

  it("hides the beta section when no beta features are available", () => {
    betaFeatures.none = true
    const { container } = renderBetaExperienceSection(false)

    expect(container).toBeEmptyDOMElement()
  })
})
