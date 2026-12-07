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
    betaExperience: { sidePanel },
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

  it("hides the beta section in Safari when no beta features are available", () => {
    vi.stubEnv("BROWSER", "safari")
    const { container } = renderBetaExperienceSection(false)

    expect(container).toBeEmptyDOMElement()
  })
})
