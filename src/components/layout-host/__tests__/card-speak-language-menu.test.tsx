// @vitest-environment jsdom
import type { LanguageTag } from "@read-frog/definitions"
import type { ReactNode } from "react"
import type { ReadAloudSelection } from "@/components/read-aloud-language/use-read-aloud-selection"
import type { SpeechLanguage } from "@/hooks/use-text-to-speech"
import { listSpeakTexts } from "@read-frog/layout-engine/dom"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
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

const dutchPicked: ReadAloudSelection = {
  ...selection,
  picked: "nl",
  resolve: async () => ({ language: "nl", source: "picked" }),
}

function renderCard(
  children: ReactNode,
  {
    enabled = true,
    selection: readAloud = selection,
    targetCode = "zh-Hans",
  }: { enabled?: boolean; selection?: ReadAloudSelection; targetCode?: LanguageTag } = {},
) {
  const store = createStore()
  store.set(configAtom, DEFAULT_CONFIG)
  render(
    <Provider store={store}>
      <CardSpeakLanguageMenu
        enabled={enabled}
        selection={readAloud}
        targetCode={targetCode}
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

  it("reads a speaker's text as the layout does, so a press on the speaker can stop it", async () => {
    await storage.setItem("local:readAloudRecentPicks", ["nl"])
    renderCard(
      <p>
        <button type="button" data-speak="">
          {"  gezellig\n   koffie  "}
        </button>
      </p>,
    )

    rest(screen.getByRole("button", { name: "gezellig koffie" }))
    fireEvent.click(await screen.findByRole("button", { name: "Dutch" }))

    expect(read.mock.lastCall?.[0]).toBe(listSpeakTexts(document.body)[0]?.text)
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

  it("checks the picked language only on speakers that read in it", async () => {
    renderCard(
      <p>
        <button type="button" data-speak="gezellig">
          word
        </button>
        <button type="button" data-speak="温馨舒适">
          definition
        </button>
      </p>,
      { selection: dutchPicked },
    )

    rest(screen.getByRole("button", { name: "word" }))
    expect(await screen.findByRole("button", { name: "Dutch" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )

    // Dutch cannot write it: pressing reads it in the answer's language, Auto's.
    rest(screen.getByRole("button", { name: "definition" }))
    await screen.findByRole("button", { name: "Simplified Chinese auto" })
    expect(screen.getByRole("button", { name: "Simplified Chinese auto" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    expect(screen.queryByRole("button", { name: "Dutch" })).toBeNull()
  })

  it("checks a language picked for the selection's script that is not its usual one", async () => {
    // CLDR writes Serbian in Cyrillic only.
    renderCard(
      <button type="button" data-speak="hvala">
        word
      </button>,
      {
        selection: {
          ...selection,
          source: { key: "selection:1", text: "hvala", origin: {} },
          picked: "sr",
          resolve: async () => ({ language: "sr", source: "picked" }),
        },
        targetCode: "en",
      },
    )

    rest(screen.getByRole("button", { name: "word" }))
    expect(await screen.findByRole("button", { name: "Serbian" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
  })

  it("leaves focus where it is wherever its menu is pressed, so the popover stays open", async () => {
    await storage.setItem("local:readAloudRecentPicks", ["nl"])
    renderCard(
      <button type="button" data-speak="gezellig">
        speak
      </button>,
    )
    rest(screen.getByRole("button", { name: "speak" }))
    const menu = await screen.findByRole("dialog", { name: "speak.readAloudIn" })

    for (const part of [
      within(menu).getByText("speak.readAloudIn"),
      within(menu).getByRole("separator"),
      await within(menu).findByRole("button", { name: "Dutch" }),
      menu,
    ]) {
      // False: the press's default was prevented.
      expect(fireEvent.mouseDown(part)).toBe(false)
    }
  })

  it("opens no menu over the full list of languages", async () => {
    renderCard(
      <button type="button" data-speak="gezellig">
        speak
      </button>,
    )
    const speaker = screen.getByRole("button", { name: "speak" })
    rest(speaker)
    fireEvent.click(await screen.findByRole("button", { name: "speak.moreLanguages" }))
    await screen.findByPlaceholderText("translationHub.searchLanguages")

    fireEvent.pointerLeave(speaker)
    rest(speaker)
    await new Promise((resolve) => setTimeout(resolve, 600))

    expect(screen.getByPlaceholderText("translationHub.searchLanguages")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "speak.moreLanguages" })).toBeNull()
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
