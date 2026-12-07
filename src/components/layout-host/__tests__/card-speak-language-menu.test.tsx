// @vitest-environment jsdom
import type { ReactNode } from "react"
import type { ReadAloudSelection } from "@/components/read-aloud-language/use-read-aloud-selection"
import type { SpeechLanguage } from "@/hooks/use-text-to-speech"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { storage } from "#imports"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { CardSpeakLanguageMenu } from "../card-speak-language-menu"

const read = vi.fn<(text: string, language: SpeechLanguage) => void>()
const pick = vi.fn<(language: string | null) => void>()

const selection: ReadAloudSelection = {
  source: { key: "selection:1", text: "gezellig", origin: {} },
  picked: null,
  resolveAuto: async () => ({ language: "en", source: "context" }),
  resolve: async () => ({ language: "en", source: "context" }),
  pick,
}

function renderCard(children: ReactNode, { enabled = true } = {}) {
  const store = createStore()
  store.set(configAtom, DEFAULT_CONFIG)
  render(
    <Provider store={store}>
      <CardSpeakLanguageMenu
        enabled={enabled}
        selection={selection}
        targetCode="zh-Hans"
        read={read}
      >
        {children}
      </CardSpeakLanguageMenu>
    </Provider>,
  )
}

function rest(element: Element) {
  fireEvent.pointerMove(element, { pointerType: "mouse" })
}

afterEach(async () => {
  cleanup()
  vi.clearAllMocks()
  await storage.removeItem("local:readAloudRecentPicks")
})

describe("CardSpeakLanguageMenu", () => {
  it("opens Read aloud in at a speaker the pointer rests on, and reads its text in the language picked", async () => {
    await storage.setItem("local:readAloudRecentPicks", ["nl"])
    renderCard(
      <p>
        <button type="button" data-speak="gezellig">
          speak
        </button>
      </p>,
    )

    rest(screen.getByRole("button", { name: "speak" }))
    await screen.findByRole("dialog", { name: "speak.readAloudIn" })
    // Chinese, the answer's language, cannot write it: it is the selection's.
    expect(await screen.findByRole("button", { name: "English auto" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    fireEvent.click(await screen.findByRole("button", { name: "Dutch" }))

    expect(pick).toHaveBeenCalledExactlyOnceWith("nl")
    expect(read).toHaveBeenCalledExactlyOnceWith("gezellig", { language: "nl", source: "picked" })
  })

  it("names as Auto the language the speaker reads in, and goes back to it", async () => {
    renderCard(
      <p lang="es">
        <button type="button" data-speak="">
          paciencia
        </button>
      </p>,
    )

    rest(screen.getByRole("button", { name: "paciencia" }))
    fireEvent.click(await screen.findByRole("button", { name: "Spanish auto" }))

    expect(pick).toHaveBeenCalledExactlyOnceWith(null)
    const [text, language] = read.mock.lastCall!
    expect(text).toBe("paciencia")
    await expect(typeof language === "function" ? language() : language).resolves.toEqual({
      language: "es",
      source: "context",
    })
  })

  it("opens nothing for a speaker that has nothing to read yet, nor without a selection", async () => {
    renderCard(
      <button type="button" data-speak="gezellig" aria-disabled="true">
        waiting
      </button>,
    )
    rest(screen.getByRole("button", { name: "waiting" }))
    cleanup()
    renderCard(
      <button type="button" data-speak="gezellig">
        preview
      </button>,
      { enabled: false },
    )
    rest(screen.getByRole("button", { name: "preview" }))

    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(screen.queryByRole("dialog")).toBeNull()
  })
})
