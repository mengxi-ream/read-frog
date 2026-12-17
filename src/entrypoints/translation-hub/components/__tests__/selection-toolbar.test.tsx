// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { findSelectionToolbarAction } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { hubActionRunAtom, inputTextAtom, shownHubResultViewAtom } from "../../atoms"
import { TextInput } from "../text-input"

// Per instance, as the real hook's state is.
vi.mock("@/hooks/use-text-to-speech", async () => {
  const { useState } = await import("react")
  return {
    useTextToSpeech: () => {
      const [isPlaying, setIsPlaying] = useState(false)
      return {
        play: async () => setIsPlaying(true),
        stop: () => setIsPlaying(false),
        isFetching: false,
        isPlaying,
      }
    },
  }
})

const INPUT = "The committee postponed the decision.\n\nIt cited concerns."
const DICTIONARY = findSelectionToolbarAction(
  DEFAULT_CONFIG.selectionToolbar,
  BUILT_IN_DICTIONARY_ACTION_ID,
)!.name

async function renderInput(configure?: (config: typeof DEFAULT_CONFIG) => void) {
  const config = structuredClone(DEFAULT_CONFIG)
  configure?.(config)
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  store.set(inputTextAtom, INPUT)
  render(
    <Provider store={store}>
      <TextInput />
    </Provider>,
  )
  return { store, textarea: screen.getByRole<HTMLTextAreaElement>("textbox") }
}

function select(textarea: HTMLTextAreaElement, text: string) {
  const start = INPUT.indexOf(text)
  act(() => {
    textarea.focus()
    textarea.setSelectionRange(start, start + text.length)
    fireEvent.select(textarea)
  })
}

function queryToolbar() {
  return screen.queryByRole("toolbar", { name: i18n.t("translationHub.selectionActions") })
}

/** Runs what is queued: the box's read after a release, and jsdom's `select` for `setSelectionRange`. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve))
    await new Promise((resolve) => setImmediate(resolve))
  })
}

describe("HubSelectionToolbar", () => {
  // jsdom has no rects for a range, where the toolbar measures the selection's caret.
  beforeAll(() => {
    Range.prototype.getBoundingClientRect = () => new DOMRect()
  })

  afterAll(() => {
    Reflect.deleteProperty(Range.prototype, "getBoundingClientRect")
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    fakeBrowser.reset()
  })

  it("offers read-aloud and the selection toolbar's actions on a selection", async () => {
    const { textarea } = await renderInput()
    expect(queryToolbar()).not.toBeInTheDocument()

    select(textarea, "committee")

    const toolbar = within(queryToolbar()!)
    expect(toolbar.getByRole("button", { name: i18n.t("action.speak") })).toBeInTheDocument()
    expect(toolbar.getByRole("button", { name: DICTIONARY })).toBeInTheDocument()
    expect(toolbar.getByRole("button", { name: i18n.t("action.moreActions") })).toBeInTheDocument()
  })

  it("runs an action on the selection as it is when pressed, and shows its results", async () => {
    const { store, textarea } = await renderInput()
    select(textarea, "committee")
    const dictionary = within(queryToolbar()!).getByRole("button", { name: DICTIONARY })
    // Moved since the toolbar showed, with no event for it yet.
    const start = INPUT.indexOf("decision")
    textarea.setSelectionRange(start, start + "decision".length)

    fireEvent.click(dictionary)

    expect(store.get(hubActionRunAtom)).toMatchObject({
      actionId: BUILT_IN_DICTIONARY_ACTION_ID,
      selectionText: "decision",
      paragraphsText: "The committee postponed the decision.",
    })
    expect(store.get(shownHubResultViewAtom)).toBe("action")
    expect(queryToolbar()).not.toBeInTheDocument()
  })

  // Chrome fires `select` when the box gets its focus back after an action runs.
  it("stays away after an action runs or Escape, until the selection changes", async () => {
    const { textarea } = await renderInput()
    select(textarea, "committee")
    fireEvent.click(within(queryToolbar()!).getByRole("button", { name: DICTIONARY }))

    fireEvent.select(textarea)
    expect(queryToolbar()).not.toBeInTheDocument()

    select(textarea, "decision")
    expect(queryToolbar()).toBeInTheDocument()
    fireEvent.keyUp(textarea, { key: "Escape" })
    fireEvent.keyUp(textarea, { key: "Shift" })
    expect(queryToolbar()).not.toBeInTheDocument()

    fireEvent.pointerDown(textarea)
    select(textarea, "decision")
    fireEvent.pointerUp(document)
    await settle()
    expect(queryToolbar()).toBeInTheDocument()
  })

  // The side panel sets the box's text to the page's selection while it follows it.
  it("goes when the box's text is set from code, and forgets what was dismissed", async () => {
    const { store, textarea } = await renderInput()
    select(textarea, "committee")

    act(() => store.set(inputTextAtom, `${INPUT} More.`))
    expect(queryToolbar()).not.toBeInTheDocument()

    select(textarea, "decision")
    fireEvent.keyUp(textarea, { key: "Escape" })
    act(() => store.set(inputTextAtom, `${INPUT} Even more.`))
    select(textarea, "decision")
    expect(queryToolbar()).toBeInTheDocument()
  })

  // A press that drags the selected text ends in `pointercancel`, not `pointerup`, and on macOS a
  // right-click's menu can take the release.
  it("ends a drag the browser cancels, and starts none on a right-click", async () => {
    const { textarea } = await renderInput()

    fireEvent.pointerDown(textarea)
    fireEvent.pointerCancel(document)
    select(textarea, "committee")
    expect(queryToolbar()).toBeInTheDocument()

    fireEvent.pointerDown(textarea, { button: 2 })
    select(textarea, "decision")
    expect(queryToolbar()).toBeInTheDocument()
  })

  // The toolbar would sit where the text can be dropped.
  it("stays away while the selected text is dragged, and comes back when the drag ends", async () => {
    const { textarea } = await renderInput()
    select(textarea, "committee")

    fireEvent.pointerDown(textarea)
    fireEvent.dragStart(textarea)
    fireEvent.pointerCancel(document)
    expect(queryToolbar()).not.toBeInTheDocument()

    fireEvent.dragEnd(textarea)
    expect(queryToolbar()).toBeInTheDocument()
  })

  // The browser takes the touch for the pan and sends `pointercancel`, with no drag after it.
  it("comes back when a press turns into a pan of the box", async () => {
    const { textarea } = await renderInput()
    select(textarea, "committee")

    fireEvent.pointerDown(textarea, { pointerType: "touch" })
    expect(queryToolbar()).not.toBeInTheDocument()
    fireEvent.pointerCancel(document, { pointerType: "touch" })
    await settle()

    expect(queryToolbar()).toBeInTheDocument()
  })

  // Chrome collapses the selection only after the click's `pointerup`, `mouseup` and `click`, with
  // no event for it before the next frame.
  it("stays away after a click inside the selection takes it away", async () => {
    const { textarea } = await renderInput()
    select(textarea, "committee")
    // jsdom's own `select` for it, which would otherwise come after the click and read the caret.
    await settle()

    fireEvent.pointerDown(textarea)
    fireEvent.pointerUp(document)
    fireEvent.mouseUp(textarea)
    fireEvent.click(textarea)
    const caret = INPUT.indexOf("committee") + 5
    vi.spyOn(textarea, "selectionStart", "get").mockReturnValue(caret)
    vi.spyOn(textarea, "selectionEnd", "get").mockReturnValue(caret)
    await settle()

    expect(queryToolbar()).not.toBeInTheDocument()
  })

  // On macOS a Ctrl+click presses the main button, and its context menu takes the release.
  it("ends a press whose release a context menu takes", async () => {
    const { textarea } = await renderInput()

    fireEvent.pointerDown(textarea, { ctrlKey: true })
    fireEvent.contextMenu(textarea)
    select(textarea, "committee")

    expect(queryToolbar()).toBeInTheDocument()
  })

  // The toolbar goes on the next click or key, while the reading plays on.
  it("reads the selection aloud with the box's own read-aloud, which can stop it", async () => {
    const { textarea } = await renderInput()
    select(textarea, "committee")

    fireEvent.click(within(queryToolbar()!).getByRole("button", { name: i18n.t("action.speak") }))
    fireEvent.keyUp(textarea, { key: "Escape" })
    expect(queryToolbar()).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: i18n.t("action.playing") }))

    expect(
      screen.getByRole("button", { name: i18n.t("translationHub.speakSourceText") }),
    ).toBeInTheDocument()
  })

  it("shows nothing for a selection of only whitespace", async () => {
    const { textarea } = await renderInput()

    select(textarea, "\n\n")

    expect(queryToolbar()).not.toBeInTheDocument()
  })

  it("waits for a drag to end, and goes on Escape or a press outside", async () => {
    const { textarea } = await renderInput()

    fireEvent.pointerDown(textarea)
    select(textarea, "committee")
    expect(queryToolbar()).not.toBeInTheDocument()
    fireEvent.pointerUp(document)
    await settle()
    expect(queryToolbar()).toBeInTheDocument()

    fireEvent.keyUp(textarea, { key: "Escape" })
    expect(queryToolbar()).not.toBeInTheDocument()

    select(textarea, "committee")
    fireEvent.pointerDown(document.body)
    expect(queryToolbar()).not.toBeInTheDocument()
  })

  it("offers only read-aloud while AI actions are off", async () => {
    const { textarea } = await renderInput((config) => {
      config.customActions.enabled = false
    })

    select(textarea, "committee")

    expect(within(queryToolbar()!).getAllByRole("button")).toHaveLength(1)
  })

  // Turned on from the options page while the toolbar shows.
  it("is placed again when its actions change, as they set its width", async () => {
    // jsdom lays nothing out: the box is 300 px wide, each of the toolbar's buttons 30 px, and the
    // selection ends 280 px in.
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this instanceof HTMLTextAreaElement) return 300
      return this.getAttribute("role") === "toolbar"
        ? this.querySelectorAll("button").length * 30
        : 0
    })
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.tagName === "SPAN" ? 280 : 0
    })
    const { store, textarea } = await renderInput((config) => {
      config.customActions.enabled = false
    })
    select(textarea, "committee")
    expect(queryToolbar()).toHaveStyle({ left: "266px" })

    const config = store.get(configAtom)
    act(() =>
      store.set(configAtom, {
        ...config,
        customActions: { ...config.customActions, enabled: true },
      }),
    )

    const buttons = within(queryToolbar()!).getAllByRole("button").length
    expect(buttons).toBeGreaterThan(1)
    expect(queryToolbar()).toHaveStyle({ left: `${300 - buttons * 30 - 4}px` })
  })
})
