// @vitest-environment jsdom
import type { ReactNode } from "react"
import type { Config } from "@/types/config/config"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { SubtitlesCustomCssPage } from "../index"

vi.mock("@/components/ui/css-code-editor", () => ({
  CSSCodeEditor: (props: { value?: string; onChange?: (value: string) => void }) => (
    <textarea
      aria-label="css"
      value={props.value}
      onChange={(event) => props.onChange?.(event.target.value)}
    />
  ),
}))

vi.mock("../../../../../components/page-layout", () => ({
  PageLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))

vi.mock("../../../../../components/config-detail-section", () => ({
  ConfigDetailSection: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))

vi.mock("../../style-editor/subtitles-preview", () => ({
  SubtitlesPreview: ({ previewCSS }: { previewCSS?: string }) => (
    <pre data-testid="preview">{previewCSS}</pre>
  ),
}))

vi.mock("../preset-template-select", () => ({
  PresetTemplateSelect: () => null,
}))

const SAVE = "options.videoSubtitles.style.customCSS.editor.saveButton"
const SAVED = "options.videoSubtitles.style.customCSS.editor.savedButton"

const OLD = ".a { color: red; }"
const FROM_ELSEWHERE = ".a { color: blue; }"
const MINE = ".a { color: green; }"

function withCss(config: Config, customCSS: string): Config {
  const next = structuredClone(config)
  next.videoSubtitles.style.customCSS = customCSS
  return next
}

async function renderPage(css: string) {
  const config = withCss(DEFAULT_CONFIG, css)
  // The atom reads the stored config once the page mounts.
  await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, config)
  const store = createStore()
  store.set(configAtom, config)
  render(
    <Provider store={store}>
      <SubtitlesCustomCssPage />
    </Provider>,
  )
  return store
}

/** The CSS changes outside the page, as when another device's change lands. */
async function changeCssElsewhere(store: ReturnType<typeof createStore>, css: string) {
  const next = withCss(store.get(configAtom), css)
  await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, next)
  act(() => store.set(configAtom, next))
}

async function advanceDebounce() {
  await act(async () => {
    vi.advanceTimersByTime(500)
    await Promise.resolve()
  })
}

function type(css: string) {
  fireEvent.change(screen.getByLabelText("css"), { target: { value: css } })
}

async function save() {
  await advanceDebounce()
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: SAVE }))
    await Promise.resolve()
  })
}

describe("the subtitles custom CSS page, when the CSS changes elsewhere", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it("shows it in the editor and the preview, with nothing to save, while the text has no unsaved edits", async () => {
    const store = await renderPage(OLD)

    await changeCssElsewhere(store, FROM_ELSEWHERE)
    await advanceDebounce()

    expect(screen.getByLabelText("css")).toHaveValue(FROM_ELSEWHERE)
    expect(screen.getByTestId("preview")).toHaveTextContent(FROM_ELSEWHERE)
    expect(screen.getByRole("button", { name: SAVED })).toBeDisabled()
  })

  it("keeps unsaved edits, which a save then writes", async () => {
    const store = await renderPage(OLD)

    type(MINE)
    await changeCssElsewhere(store, FROM_ELSEWHERE)
    expect(screen.getByLabelText("css")).toHaveValue(MINE)
    await save()

    expect(store.get(configAtom).videoSubtitles.style.customCSS).toBe(MINE)
  })
})
