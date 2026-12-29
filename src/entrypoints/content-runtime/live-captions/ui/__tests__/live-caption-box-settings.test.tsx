// @vitest-environment jsdom
import type { LiveCaption } from "../../atoms"
import type { Config } from "@/types/config/config"
import { act, render } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { liveCaptionAtom } from "../../atoms"
import { LiveCaptionBox } from "../live-caption-box"

vi.mock("@/utils/atoms/storage-adapter", () => ({
  storageAdapter: { get: () => new Promise(() => {}), watch: () => () => {} },
}))

const SPOKEN: LiveCaption["lines"] = [{ key: "f0", text: "hello there", translation: "你好" }]
const LISTENING: LiveCaption["lines"] = [{ key: "listening", text: "listening", translation: "" }]

function renderBox(
  lines: LiveCaption["lines"],
  displayMode: Config["liveCaptions"]["displayMode"],
) {
  const store = createStore()
  const setDisplayMode = (mode: typeof displayMode) =>
    store.set(configAtom, {
      ...DEFAULT_CONFIG,
      liveCaptions: { ...DEFAULT_CONFIG.liveCaptions, sourceLanguage: "ja", displayMode: mode },
    })
  setDisplayMode(displayMode)
  const setLines = (next: LiveCaption["lines"]) =>
    store.set(liveCaptionAtom, { lines: next, layer: "page" })
  setLines(lines)

  const { container } = render(
    <Provider store={store}>
      <LiveCaptionBox />
    </Provider>,
  )
  const row = (name: string) => container.querySelector<HTMLElement>(`.subtitles-${name}`)!
  return {
    box: container.querySelector<HTMLElement>(".rf-live-caption-box")!,
    original: row("main"),
    translation: row("translation"),
    setDisplayMode,
    setLines,
  }
}

describe("LiveCaptionBox settings", () => {
  beforeEach(() => {
    window.matchMedia = () =>
      ({ matches: false, addEventListener() {}, removeEventListener() {} }) as never
  })

  it("switches to translation only and back on the caption that is showing", () => {
    const { original, translation, setDisplayMode } = renderBox(SPOKEN, "bilingual")
    expect(original).toHaveTextContent("hello there")
    expect(original.lang).toBe("ja")

    act(() => setDisplayMode("translationOnly"))
    expect(original.style.display).toBe("none")
    expect(translation).toHaveTextContent("你好")

    act(() => setDisplayMode("bilingual"))
    expect(original.style.display).toBe("")
    expect(original).toHaveTextContent("hello there")
  })

  it("says it is listening with the original hidden, then waits unseen for a translation", () => {
    const { box, translation, setLines } = renderBox(LISTENING, "translationOnly")
    expect(translation).toHaveTextContent("listening")
    expect(box.dataset.idle).toBe("false")

    act(() => setLines([{ key: "f0", text: "hello", translation: "" }]))
    expect(box.dataset.idle).toBe("true")

    act(() => setLines(SPOKEN))
    expect(box.dataset.idle).toBe("false")
    expect(translation).toHaveTextContent("你好")
  })
})
