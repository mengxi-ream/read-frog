// @vitest-environment jsdom
import type { VocabLang, VocabLevel, VocabProfile } from "@read-frog/api-contract"
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { LevelsSection } from "../levels-section"

/** The server's side: a language not being learned keeps the level it had, listed still. */
const server = vi.hoisted(() => ({
  levels: {} as Partial<Record<VocabLang, VocabLevel>>,
  /** `undefined` for a server that predates it. */
  skipped: undefined as VocabLang[] | undefined,
  calls: [] as unknown[],
  /** Holds or refuses the next save. */
  beforeSave: null as (() => Promise<void>) | null,
  /** Holds the next list's answer, read before, or refuses it. */
  beforeList: null as Promise<void> | null,
}))
const sendMessageMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<void>>())

vi.mock("@/utils/orpc/client", async () => {
  const { createTanstackQueryUtils } = await import("@orpc/tanstack-query")
  const profileOf = (lang: VocabLang): VocabProfile => ({
    lang,
    level: server.levels[lang]!,
    thresholdRank: 5000,
    v: 1,
  })
  const save = async (call: unknown) => {
    server.calls.push(call)
    const wait = server.beforeSave
    server.beforeSave = null
    await wait?.()
  }
  const client = {
    vocab: {
      profiles: async () => {
        const answer = {
          profiles: (Object.keys(server.levels) as VocabLang[]).sort().map(profileOf),
          skipped: server.skipped,
        }
        const wait = server.beforeList
        server.beforeList = null
        await wait
        return answer
      },
      setLevel: async (input: { lang: VocabLang; level: VocabLevel }) => {
        await save(input)
        server.levels[input.lang] = input.level
        server.skipped = server.skipped?.filter((lang) => lang !== input.lang)
        return profileOf(input.lang)
      },
      setSkipped: async (input: { lang: VocabLang; skipped: boolean }) => {
        await save(input)
        server.skipped = [...(server.skipped ?? []), input.lang]
        return { skipped: server.skipped }
      },
    },
  }
  return { orpc: createTanstackQueryUtils(client as never) }
})
vi.mock("@/utils/message", () => ({ sendMessage: sendMessageMock }))
vi.mock("@/utils/auth/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "ada" } }, isPending: false }) },
}))
vi.mock("@/components/user-account-menu/shared", () => ({ openLogIn: vi.fn<() => void>() }))
vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, values?: string[]) => (values?.length ? `${key}:${values.join(",")}` : key),
  },
  getUiLocale: () => "en",
}))

const NOT_LEARNING = "difficultWords.level.notLearning"

const selectOf = (language: string) =>
  screen.getByRole("combobox", { name: `difficultWords.level.title:${language}` })
/** Each row's language and what is picked in it, in order. */
const rows = () =>
  screen
    .getAllByRole("combobox")
    .map((select) => [
      select.getAttribute("aria-label")!.split(":")[1],
      select.querySelector("[data-slot=select-value]")!.textContent,
    ])

async function renderSection() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LevelsSection />
    </QueryClientProvider>,
  )
  await screen.findAllByRole("combobox")
}

async function pick(language: string, choice: RegExp) {
  fireEvent.click(selectOf(language))
  const option = within(await screen.findByRole("listbox")).getByRole("option", { name: choice })
  await act(async () => {
    fireEvent.pointerDown(option)
    fireEvent.click(option)
  })
}

describe("LevelsSection", () => {
  beforeEach(() => {
    server.levels = { en: "C1", es: "C2" }
    server.skipped = []
    server.calls = []
    server.beforeSave = null
    server.beforeList = null
    sendMessageMock.mockReset()
    sendMessageMock.mockResolvedValue()
  })

  it("lists a language not being learned as such, with a level kept for it or none ever given", async () => {
    server.skipped = ["es", "de"]
    await renderSection()
    expect(rows()).toEqual([
      ["German", NOT_LEARNING],
      ["English", "C1"],
      ["Spanish", NOT_LEARNING],
    ])
  })

  it("lists the levels alone for a server that predates it", async () => {
    server.skipped = undefined
    await renderSection()
    expect(rows()).toEqual([
      ["English", "C1"],
      ["Spanish", "C2"],
    ])
  })

  it("says a language is not being learned, and gives a level again, telling the open pages of each", async () => {
    await renderSection()

    await pick("Spanish", /^difficultWords\.level\.notLearning/)
    await waitFor(() => expect(selectOf("Spanish")).toHaveTextContent(NOT_LEARNING))
    expect(sendMessageMock.mock.calls).toEqual([
      ["broadcastDifficultWordsNotLearning", { lang: "es", skipped: true }],
    ])

    sendMessageMock.mockClear()
    await pick("Spanish", /^A2/)
    await waitFor(() => expect(selectOf("Spanish")).toHaveTextContent("A2"))
    expect(sendMessageMock.mock.calls).toEqual([
      ["broadcastDifficultWordsLevel", { lang: "es", v: 1 }],
    ])
    expect(server.calls).toEqual([
      { lang: "es", skipped: true },
      { lang: "es", level: "A2" },
    ])
    expect(rows()).toEqual([
      ["English", "C1"],
      ["Spanish", "A2"],
    ])
  })

  it.each([
    [/^difficultWords\.level\.notLearning/, NOT_LEARNING],
    [/^A2/, "A2"],
  ])(
    "keeps a choice saved while an older list is on its way, and shows what changed elsewhere since: %s",
    async (choice, shown) => {
      await renderSection()
      let answer = () => {}
      server.beforeList = new Promise((resolve) => {
        answer = resolve
      })
      // The settings are looked at again.
      act(() => focusManager.setFocused(false))
      act(() => focusManager.setFocused(true))
      onTestFinished(() => focusManager.setFocused(undefined))
      await waitFor(() => expect(server.beforeList).toBeNull())
      server.levels.de = "B1"

      await pick("Spanish", choice)
      await waitFor(() => expect(selectOf("Spanish")).toHaveTextContent(shown))
      await act(async () => {
        answer()
        // Long enough for the older list to be shown, if it is taken.
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      expect(rows()).toEqual([
        ["German", "B1"],
        ["English", "C1"],
        ["Spanish", shown],
      ])
    },
  )

  it("keeps the rows when the list can't be loaded again after a save", async () => {
    await renderSection()
    const refused = Promise.reject(new Error("offline"))
    refused.catch(() => {})
    server.beforeList = refused

    await pick("Spanish", /^A2/)
    await waitFor(() => expect(server.beforeList).toBeNull())
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(rows()).toEqual([
      ["English", "C1"],
      ["Spanish", "A2"],
    ])
  })

  it("takes one choice at a time, and keeps the level when a save fails", async () => {
    let fail = () => {}
    server.beforeSave = () =>
      new Promise((_resolve, reject) => {
        fail = () => reject(new Error("offline"))
      })
    await renderSection()

    await pick("Spanish", /^difficultWords\.level\.notLearning/)
    await waitFor(() => expect(selectOf("English")).toBeDisabled())
    expect(selectOf("Spanish")).toBeDisabled()

    await act(async () => fail())
    await waitFor(() => expect(selectOf("Spanish")).toBeEnabled())
    expect(selectOf("Spanish")).toHaveTextContent("C2")
    expect(sendMessageMock).not.toHaveBeenCalled()
  })
})
