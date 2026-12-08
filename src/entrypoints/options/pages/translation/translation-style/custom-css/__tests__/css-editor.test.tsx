// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { CSSEditor } from "../css-editor"

vi.mock("@/components/ui/css-code-editor", () => ({
  CSSCodeEditor: (props: { value?: string; onChange?: (value: string) => void }) => (
    <textarea
      aria-label="css"
      value={props.value}
      onChange={(event) => props.onChange?.(event.target.value)}
    />
  ),
}))

const SAVE = "options.translation.translationStyle.customCSS.editor.saveButton"
const SAVED = "options.translation.translationStyle.customCSS.editor.savedButton"

const OLD = ".a { color: red; }"
const FROM_ELSEWHERE = ".a { color: blue; }"
const MINE = ".a { color: green; }"

function withCss(config: Config, customCSS: string): Config {
  const next = structuredClone(config)
  next.pageTranslation.translationNodeStyle.customCSS = customCSS
  return next
}

async function renderEditor(css: string) {
  const config = withCss(DEFAULT_CONFIG, css)
  // The atom reads the stored config once the editor mounts.
  await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, config)
  const store = createStore()
  store.set(configAtom, config)
  render(
    <Provider store={store}>
      <CSSEditor />
    </Provider>,
  )
  return store
}

/** The CSS changes outside the editor, as when another device's change lands. */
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

function savedCss(store: ReturnType<typeof createStore>) {
  return store.get(configAtom).pageTranslation.translationNodeStyle.customCSS
}

describe("the custom CSS editor, when the CSS changes elsewhere", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it("shows it, with nothing to save, while the text has no unsaved edits", async () => {
    const store = await renderEditor(OLD)

    await changeCssElsewhere(store, FROM_ELSEWHERE)
    await advanceDebounce()

    expect(screen.getByLabelText("css")).toHaveValue(FROM_ELSEWHERE)
    expect(screen.getByRole("button", { name: SAVED })).toBeDisabled()
  })

  it("keeps unsaved edits, which a save then writes", async () => {
    const store = await renderEditor(OLD)

    type(MINE)
    await changeCssElsewhere(store, FROM_ELSEWHERE)
    expect(screen.getByLabelText("css")).toHaveValue(MINE)
    await save()

    expect(savedCss(store)).toBe(MINE)
  })
})
