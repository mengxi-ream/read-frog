// @vitest-environment jsdom
import { render } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { expect, it } from "vitest"
import {
  buildContextSnapshot,
  createRangeSnapshot,
} from "@/entrypoints/content-runtime/selection/utils"
import { currentSubtitleAtom, sourceTrackAtom, translatedTrackAtom } from "../../atoms"
import { MainSubtitle, TranslationSubtitle } from "../subtitle-lines"

it("says the whole sentence of a line that is a part of it, for a selection's context", () => {
  const store = createStore()
  const first = {
    text: "Although we never see it,",
    start: 0,
    end: 1000,
    isContinued: true as const,
  }
  const last = { text: "we have maps of it.", start: 1000, end: 2000 }
  store.set(sourceTrackAtom, [first, last])
  store.set(translatedTrackAtom, [
    { ...first, translation: "虽然我们看不到它，" },
    { ...last, translation: "但我们有它的地图。" },
  ])
  store.set(currentSubtitleAtom, { ...last, translation: "但我们有它的地图。" })

  const { container } = render(
    <Provider store={store}>
      <MainSubtitle />
      <TranslationSubtitle />
    </Provider>,
  )

  const selectIn = (line: string) => {
    const text =
      container.querySelector(`${line} [data-slot="subtitle-word"]`) ??
      container.querySelector(line)!
    const range = document.createRange()
    range.selectNodeContents(text)
    return buildContextSnapshot({ text: text.textContent, ranges: [createRangeSnapshot(range)] })
  }
  expect(selectIn(".subtitles-main")?.text).toBe("Although we never see it, we have maps of it.")
  expect(selectIn(".subtitles-translation")?.text).toBe("虽然我们看不到它，但我们有它的地图。")
})
