// @vitest-environment jsdom
import type { ReactNode } from "react"
import type { PanelTarget } from "../host/types"
import type { SpeechLanguage } from "@/hooks/use-text-to-speech"
import { cleanup, renderHook } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { useMenuReadAloud } from "../use-menu-read-aloud"

type Listener = (message: { data: { selectionText: string; windowId: number } }) => void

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

vi.mock("@/hooks/use-text-to-speech", () => ({
  useTextToSpeech: () => ({ play: playMock }),
}))

afterEach(() => {
  cleanup()
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
  listeners.clear()
  vi.clearAllMocks()
})

const window3: PanelTarget = { kind: "window", windowId: 3 }

const JAPANESE_ANSWER =
  "江戸時代には江戸と呼ばれ、徳川幕府が置かれた政治の中心地でした。明治時代に入ると天皇が京都から移り、名前も東京に改められました。その後、関東大震災や戦争で大きな被害を受けましたが、そのたびに復興を遂げ、現在では世界でも有数の大都市として知られています。電車や地下鉄の路線が細かく張り巡らされているため、観光客でも車を使わずに多くの名所を回ることができます。浅草の寺や渋谷の交差点、上野の美術館など、一日では見きれないほどの場所があります。"

function readAloudIn(windowId: number, selectionText: string) {
  listeners.get("readAloudInSidePanel")?.({ data: { selectionText, windowId } })
}

function wrapper({ children }: { children: ReactNode }) {
  const store = createStore()
  store.set(configAtom, DEFAULT_CONFIG)
  return <Provider store={store}>{children}</Provider>
}

describe("Read aloud from the right-click menu in the browser's own panel", () => {
  it("reads the panel's selection in its language, in the panel of the menu's window only", async () => {
    // A paragraph of a Chat answer, its first sentence selected. The panel shows no page, so
    // no page's language: the paragraph around the selection tells it.
    const answer = document.createElement("p")
    answer.innerHTML = `<ruby>東京<rt>とうきょう</rt></ruby>は日本の首都です。${JAPANESE_ANSWER}`
    document.body.append(answer)
    const range = document.createRange()
    range.setStart(answer, 0)
    range.setEnd(answer.lastChild!, "は日本の首都です。".length)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    renderHook(() => useMenuReadAloud(window3), { wrapper })

    // The menu's text keeps the furigana; the panel reads its selection without it.
    readAloudIn(4, "東京とうきょうは日本の首都です。")
    readAloudIn(3, "東京とうきょうは日本の首都です。")

    expect(playMock).toHaveBeenCalledExactlyOnceWith("東京は日本の首都です。", DEFAULT_CONFIG.tts, {
      language: expect.any(Function),
    })
    const language = playMock.mock.lastCall?.[2]?.language
    await expect(typeof language === "function" ? language() : language).resolves.toEqual({
      language: "ja",
      source: "context",
    })
  })
})
