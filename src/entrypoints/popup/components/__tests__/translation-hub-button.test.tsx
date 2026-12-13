// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { browser } from "#imports"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { TranslationHubButton } from "../translation-hub-button"

const state = vi.hoisted(() => ({ shortcut: "Alt+Shift+H" }))

vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))
vi.mock("@/utils/atoms/config", async () => {
  const jotai = await import("jotai")
  return {
    configFieldsAtomMap: {
      translationHub: jotai.atom(() => ({ enabled: true, shortcut: state.shortcut })),
    },
  }
})

function renderButton() {
  return render(
    <Provider store={createStore()}>
      <TooltipProvider>
        <TranslationHubButton />
      </TooltipProvider>
    </Provider>,
  )
}

function hubButton() {
  return screen.getByRole("button", { name: "options.tools.translationHub" })
}

afterEach(() => {
  state.shortcut = "Alt+Shift+H"
  vi.restoreAllMocks()
})

describe("TranslationHubButton", () => {
  it("opens the Translation Hub page in a new tab", () => {
    const create = vi.spyOn(browser.tabs, "create").mockResolvedValue({} as never)
    renderButton()

    fireEvent.click(hubButton())

    expect(create).toHaveBeenCalledWith({
      url: browser.runtime.getURL("/translation-hub.html"),
    })
  })

  it("says what the hub does on hover, with its shortcut", async () => {
    renderButton()
    fireEvent.mouseEnter(hubButton())
    fireEvent.mouseMove(hubButton())

    const tooltip = (await screen.findByText("popup.hub.tooltip")).closest(
      "[data-slot=tooltip-content]",
    )!
    expect(tooltip.querySelectorAll("[data-slot=kbd]").length).toBeGreaterThan(0)
  })

  it("leaves the shortcut out of the tooltip when it has none", async () => {
    state.shortcut = ""
    renderButton()
    fireEvent.mouseEnter(hubButton())
    fireEvent.mouseMove(hubButton())

    const tooltip = (await screen.findByText("popup.hub.tooltip")).closest(
      "[data-slot=tooltip-content]",
    )!
    expect(tooltip.querySelector("[data-slot=kbd]")).toBeNull()
  })
})
