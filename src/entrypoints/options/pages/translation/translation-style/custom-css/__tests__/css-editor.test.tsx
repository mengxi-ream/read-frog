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

/** Until the save's storage write has gone through or failed, and the config has what that leaves. */
async function writeSettled(write: { mock: { results: { value: unknown }[] } }) {
  await act(async () => {
    await vi.waitFor(() => expect(write.mock.results.length).toBeGreaterThan(0))
    await Promise.allSettled(write.mock.results.map((result) => result.value))
    for (let turn = 0; turn < 10; turn++) await Promise.resolve()
  })
}

/**
 * The editor leaves a write that fails to the page's log of uncaught errors.
 * A test run fails on one, so the store takes it here.
 */
function takeFailedWrites(store: ReturnType<typeof createStore>) {
  const set = store.set
  store.set = ((...args: Parameters<typeof set>) => {
    const result: unknown = set(...args)
    if (result instanceof Promise) result.catch(() => {})
    return result
  }) as typeof set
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

describe("the custom CSS editor, when the storage write of a save fails", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it("keeps the typed CSS, still to save", async () => {
    const store = await renderEditor(OLD)
    takeFailedWrites(store)
    const write = vi.spyOn(storage, "setItems").mockRejectedValueOnce(new Error("No space left"))

    type(MINE)
    await save()
    await writeSettled(write)

    expect(savedCss(store)).toBe(OLD)
    expect(screen.getByLabelText("css")).toHaveValue(MINE)
    expect(screen.getByRole("button", { name: SAVE })).toBeEnabled()

    await save()
    await writeSettled(write)
    expect(savedCss(store)).toBe(MINE)
    expect(screen.getByRole("button", { name: SAVED })).toBeDisabled()
  })
})
