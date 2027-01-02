// @vitest-environment jsdom
import { act, fireEvent, render } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { SUBTITLES_BOX_CLASS } from "@/utils/constants/subtitles"
import { currentTimeMsAtom, sourceTrackAtom } from "../../atoms"
import { subtitlesPointerAtom, wordLookupAtom } from "../../learning/atoms"
import { SubtitlesUIContext } from "../subtitles-ui-context"
import { SubtitlesView } from "../subtitles-view"

vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))

vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await import("jotai")
  const { DEFAULT_CONFIG: defaults } = await import("@/utils/constants/config")
  return {
    configAtom: atom(defaults),
    configFieldsAtomMap: {
      language: atom(defaults.language),
      videoSubtitles: atom(defaults.videoSubtitles),
    },
  }
})

vi.mock("../use-vertical-drag", () => ({
  useVerticalDrag: () => ({
    refs: { window: { current: null }, container: { current: null }, handle: { current: null } },
    windowStyle: {},
    positionStyle: {},
    isDragging: false,
  }),
}))

describe("SubtitlesView", () => {
  it("shows the cue that started while the view was hidden between cues", () => {
    const store = createStore()
    store.set(sourceTrackAtom, [
      { text: "First line", start: 0, end: 1000 },
      { text: "Second line", start: 2000, end: 3000 },
    ])
    store.set(currentTimeMsAtom, 500)

    const view = (showContent: boolean) => (
      <Provider store={store}>
        <SubtitlesUIContext value={{} as never}>
          <SubtitlesView showContent={showContent} />
        </SubtitlesUIContext>
      </Provider>
    )
    const { container, rerender } = render(view(true))
    const mainLine = () => container.querySelector(".subtitles-main")?.textContent

    expect(mainLine()).toBe("First line")

    rerender(view(false))
    act(() => store.set(currentTimeMsAtom, 2500))
    rerender(view(true))

    expect(mainLine()).toBe("Second line")
  })

  it("knows the pointer that is on the box, and forgets it when the box goes away", () => {
    const store = createStore()
    const { container, unmount } = render(
      <Provider store={store}>
        <SubtitlesUIContext value={{} as never}>
          <SubtitlesView showContent />
        </SubtitlesUIContext>
      </Provider>,
    )
    const box = container.querySelector(`.${SUBTITLES_BOX_CLASS}`)!

    fireEvent.pointerEnter(box, { pointerType: "touch" })
    expect(store.get(subtitlesPointerAtom)).toBe("touch")
    fireEvent.pointerLeave(box)
    expect(store.get(subtitlesPointerAtom)).toBeNull()

    fireEvent.pointerEnter(box)
    unmount()
    expect(store.get(subtitlesPointerAtom)).toBeNull()
  })

  describe("on a phone's player", () => {
    afterEach(() => {
      document.body.replaceChildren()
      Reflect.deleteProperty(document, "elementsFromPoint")
    })

    /** The subtitles over the layer that takes the player's taps. */
    function renderOverPlayer({ blurTranslation = false } = {}) {
      const store = createStore()
      store.set(sourceTrackAtom, [
        { text: "First line", start: 0, end: 1000, translation: "第一行" },
      ])
      store.set(currentTimeMsAtom, 500)
      const { style } = DEFAULT_CONFIG.videoSubtitles
      void store.set(configFieldsAtomMap.videoSubtitles, { style: { ...style, blurTranslation } })

      const host = document.createElement("div")
      const playerLayer = document.createElement("div")
      document.body.append(host, playerLayer)
      document.elementsFromPoint = () => [host, playerLayer]
      const onPlayerTap = vi.fn<(event: Event) => void>()
      playerLayer.addEventListener("click", onPlayerTap)

      const mount = document.createElement("div")
      host.attachShadow({ mode: "open" }).append(mount)
      render(
        <Provider store={store}>
          <SubtitlesUIContext value={{ phonePlayer: {} } as never}>
            <SubtitlesView showContent />
          </SubtitlesUIContext>
        </Provider>,
        { container: mount },
      )
      return { mount, onPlayerTap, store }
    }

    it("hands a tap beside the words to the player, where it was made", () => {
      const { mount, onPlayerTap } = renderOverPlayer()

      fireEvent.click(mount.querySelector(`.${SUBTITLES_BOX_CLASS}`)!, { clientX: 30, clientY: 40 })

      expect(onPlayerTap).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ clientX: 30, clientY: 40 }),
      )
    })

    it("keeps a tap on a word", () => {
      const { mount, onPlayerTap } = renderOverPlayer()

      fireEvent.click(mount.querySelector('[data-slot="subtitle-word"]')!)

      expect(onPlayerTap).not.toHaveBeenCalled()
    })

    it("looks a word up while text is selected on the page, and lets go of that text", () => {
      const { mount, store } = renderOverPlayer()
      const comment = document.createElement("p")
      comment.textContent = "A comment"
      document.body.append(comment)
      window.getSelection()!.selectAllChildren(comment)

      fireEvent.click(mount.querySelector('[data-slot="subtitle-word"]')!)

      expect(store.get(wordLookupAtom)).toMatchObject({ index: 0 })
      expect(window.getSelection()!.toString()).toBe("")
    })

    it.each([
      [false, 1],
      [true, 0],
    ])("keeps a tap on the translation only while it is blurred (%s)", (blurTranslation, taps) => {
      const { mount, onPlayerTap } = renderOverPlayer({ blurTranslation })

      fireEvent.click(mount.querySelector(".subtitles-translation")!)

      expect(onPlayerTap).toHaveBeenCalledTimes(taps)
    })
  })
})
