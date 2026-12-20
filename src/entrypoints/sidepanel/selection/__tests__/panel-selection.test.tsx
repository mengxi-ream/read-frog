// @vitest-environment jsdom
import type { ReactNode } from "react"
import type { PanelTarget } from "../../host/types"
import type { SpeechLanguage } from "@/hooks/use-text-to-speech"
import type { SelectionMenuAction } from "@/utils/context-menu"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { browser } from "#imports"
import { customActionRequestAtom } from "@/components/custom-action/atoms"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { streamBackgroundText } from "@/utils/content-script/background-stream-client"
import { invalidateActiveGlossaryMatcher } from "@/utils/glossary/active-matcher"
import { sendMessage } from "@/utils/message"
import { DEFAULT_BUILT_IN_AI_PROVIDER_ID } from "@/utils/providers/provider-registry"
import { PanelSelection } from "../panel-selection"
import { PANEL_TEXT_ATTRIBUTE } from "../panel-text"

type Listener = (message: { data: { windowId: number; action: SelectionMenuAction } }) => void

const { listeners, playMock } = vi.hoisted(() => ({
  listeners: new Map<string, Listener>(),
  playMock: vi.fn<
    (text: string, config: unknown, options?: { language?: SpeechLanguage }) => Promise<void>
  >(async () => {}),
}))

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: any[]) => any>(),
  onMessage: vi.fn<(...args: any[]) => any>((type: string, listener: Listener) => {
    listeners.set(type, listener)
    return () => listeners.delete(type)
  }),
}))

vi.mock("@/utils/content-script/background-stream-client", () => ({
  streamBackgroundText: vi.fn<typeof streamBackgroundText>(async () => ({
    output: "江户",
    thinking: { status: "complete", text: "" },
  })),
}))

vi.mock("@/hooks/use-text-to-speech", () => ({
  useTextToSpeech: () => ({ play: playMock, stop: vi.fn<() => void>(), isFetching: false }),
}))

// The card's own run and the dialogs a save opens are beside the point here: what the panel
// hands a card is.
vi.mock("@/components/custom-action/custom-action-panel", () => ({
  CustomActionPanel: {
    Root: ({ children }: { children: ReactNode }) => children,
    Header: () => null,
    Body: () => null,
    Footer: () => null,
    ProviderSelect: () => null,
  },
}))
vi.mock("@/components/custom-action/save-to-notebase-dialog-host", () => ({
  SaveToNotebaseDialogHost: () => null,
}))
vi.mock("@/components/ui/selection-popover/review-due-tab", () => ({
  ReviewDueTab: () => null,
}))

const window3: PanelTarget = { kind: "window", windowId: 3 }

const JAPANESE_ANSWER =
  "江戸時代には江戸と呼ばれ、徳川幕府が置かれた政治の中心地でした。明治時代に入ると天皇が京都から移り、名前も東京に改められました。その後、関東大震災や戦争で大きな被害を受けましたが、そのたびに復興を遂げ、現在では世界でも有数の大都市として知られています。電車や地下鉄の路線が細かく張り巡らされているため、観光客でも車を使わずに多くの名所を回ることができます。浅草の寺や渋谷の交差点、上野の美術館など、一日では見きれないほどの場所があります。"

let store: ReturnType<typeof createStore>

/** The glossary the background gives, for the language and the page asked about. */
let glossaryEntries: { matchKey: string; source: string; target: string; caseSensitive: boolean }[]

beforeEach(() => {
  glossaryEntries = []
  vi.mocked(sendMessage).mockImplementation((async (type: string) =>
    type === "getGlossarySnapshot"
      ? { revision: 1, scopeKey: "all", entries: glossaryEntries }
      : undefined) as unknown as typeof sendMessage)
  store = createStore()
  store.set(configAtom, DEFAULT_CONFIG)
  // The toolbar reads a selection a frame after the mouse comes up.
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    callback(0)
    return 0
  })
})

afterEach(() => {
  cleanup()
  invalidateActiveGlossaryMatcher()
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
  listeners.clear()
  fakeBrowser.reset()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function renderPanel() {
  const queryClient = new QueryClient()
  return render(
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <PanelSelection target={window3} />
      </Provider>
    </QueryClientProvider>,
  )
}

function pickInMenu(windowId: number, action: SelectionMenuAction) {
  act(() => listeners.get("sidePanelMenuAction")?.({ data: { windowId, action } }))
}

function select(node: Node, start: number, end: number) {
  const range = document.createRange()
  range.setStart(node, start)
  range.setEnd(node, end)
  window.getSelection()?.removeAllRanges()
  window.getSelection()?.addRange(range)
}

/**
 * A Chat message in the panel, marked as one piece of text that says `words`, with the model's
 * name under it as an answer has.
 */
function chatMessage(html: string, words: string) {
  const message = document.createElement("div")
  message.setAttribute(PANEL_TEXT_ATTRIBUTE, words)
  message.innerHTML = `${html}<footer>Claude Haiku 5.5</footer>`
  document.body.append(message)
  return message
}

const TOKYO_PAGE = {
  id: 12,
  windowId: 3,
  active: true,
  title: "Tokyo - Wikipedia",
  url: "https://en.wikipedia.org/wiki/Tokyo",
}

const EDO_ANSWER_HTML = "<p>Tokyo is the capital of Japan.</p><p>It was called Edo until 1868.</p>"
const EDO_ANSWER = "Tokyo is the capital of Japan.\n\nIt was called **Edo** until 1868."

/** Renders the panel beside the Tokyo page over a Chat answer, and selects "Edo" in it. */
async function selectEdoInAnswer() {
  vi.spyOn(browser.tabs, "query").mockResolvedValue([TOKYO_PAGE] as never)
  const message = chatMessage(EDO_ANSWER_HTML, EDO_ANSWER)
  const secondParagraph = message.querySelectorAll("p")[1]!.firstChild!
  renderPanel()
  // Chat's page is read once the panel asks the browser for its active tab.
  await act(async () => {})

  select(secondParagraph, "It was called ".length, "It was called Edo".length)
  act(() => {
    secondParagraph.parentElement!.dispatchEvent(
      new MouseEvent("mouseup", { bubbles: true, clientX: 40, clientY: 80 }),
    )
  })
}

/** What a translation sent the model: its instructions and its prompt, as one text. */
async function sentTranslation() {
  await waitFor(() => expect(streamBackgroundText).toHaveBeenCalledOnce())
  const [request] = vi.mocked(streamBackgroundText).mock.calls[0]!
  return JSON.stringify([request.instructions, request.prompt])
}

/** Translation on Built-in AI, whose prompt names the page; stored too, as the atom reloads it. */
async function translateOnBuiltInAi() {
  const config = structuredClone(DEFAULT_CONFIG)
  config.selectionToolbar.features.translate.providerId = DEFAULT_BUILT_IN_AI_PROVIDER_ID
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  store.set(configAtom, config)
}

describe("the selection toolbar's cards in the browser's own panel", () => {
  it("reads the panel's selection aloud from the menu in its language, in the panel of the menu's window only", async () => {
    // A paragraph of a Chat answer, its first sentence selected. The panel shows no page, so
    // no page's language: the paragraph around the selection tells it.
    const answer = chatMessage(
      `<p><ruby>東京<rt>とうきょう</rt></ruby>は日本の首都です。${JAPANESE_ANSWER}</p>`,
      `東京は日本の首都です。${JAPANESE_ANSWER}`,
    )
    const paragraph = answer.firstElementChild!
    const range = document.createRange()
    range.setStart(paragraph, 0)
    range.setEnd(paragraph.lastChild!, "は日本の首都です。".length)
    window.getSelection()?.addRange(range)
    renderPanel()

    // The menu's text keeps the furigana; the panel reads its selection without it.
    pickInMenu(4, { kind: "readAloud", selectionText: "東京とうきょうは日本の首都です。" })
    pickInMenu(3, { kind: "readAloud", selectionText: "東京とうきょうは日本の首都です。" })

    expect(playMock).toHaveBeenCalledExactlyOnceWith("東京は日本の首都です。", DEFAULT_CONFIG.tts, {
      language: expect.any(Function),
    })
    const language = playMock.mock.lastCall?.[2]?.language
    await expect(typeof language === "function" ? language() : language).resolves.toEqual({
      language: "ja",
      source: "context",
    })
  })

  it("opens a menu's AI action on a selection in a Chat message, with the page beside the panel as its page and what the message says as its text", async () => {
    await selectEdoInAnswer()
    pickInMenu(3, {
      kind: "customAction",
      actionId: BUILT_IN_DICTIONARY_ACTION_ID,
      selectionText: "Edo",
    })

    await waitFor(() => expect(store.get(customActionRequestAtom)).not.toBeNull())
    const request = store.get(customActionRequestAtom)!
    expect(request).toMatchObject({
      actionId: BUILT_IN_DICTIONARY_ACTION_ID,
      selectionText: "Edo",
      contextText: "It was called Edo until 1868.",
      surface: "context_menu",
      noteOrigin: {
        kind: "webpage",
        url: "https://en.wikipedia.org/wiki/Tokyo",
        title: "Tokyo - Wikipedia",
      },
    })
    expect(request.page).toEqual({
      kind: "given",
      title: "Tokyo - Wikipedia",
      url: "https://en.wikipedia.org/wiki/Tokyo",
      content: EDO_ANSWER,
    })
  })

  it("translates a selection in a Chat message about the page beside the panel, not the panel's own", async () => {
    await translateOnBuiltInAi()
    document.title = "Side Panel | Read Frog"
    await selectEdoInAnswer()

    pickInMenu(3, { kind: "translate", selectionText: "Edo" })

    const sent = await sentTranslation()
    expect(sent).toContain("Tokyo - Wikipedia")
    expect(sent).not.toContain("Side Panel")
  })

  it("translates the first selection in a panel just opened with the glossary's terms", async () => {
    await translateOnBuiltInAi()
    glossaryEntries = [{ matchKey: "i:edo", source: "Edo", target: "江户", caseSensitive: false }]
    await selectEdoInAnswer()

    pickInMenu(3, { kind: "translate", selectionText: "Edo" })

    expect(await sentTranslation()).toContain("江户")
  })
})
