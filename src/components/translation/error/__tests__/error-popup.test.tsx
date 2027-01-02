// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { APICallError } from "ai"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  createReactShadowHost,
  removeReactShadowHost,
} from "@/utils/react-shadow-host/create-shadow-host"
import { TranslationError } from ".."

/** Base UI's: a click sooner than this after hovering opened a popover keeps it open. */
const PATIENT_CLICK_MS = 500

describe("the popup of a translation error", () => {
  let host: HTMLElement
  // jsdom has no Popover API, yet hides what has the attribute.
  const showPopover = vi.fn<(this: HTMLElement) => void>(function () {
    this.style.display = "block"
  })
  const followLink = vi.fn<(event: Event) => void>((event) => event.preventDefault())
  const pressPage = vi.fn<() => void>()

  beforeEach(() => {
    HTMLElement.prototype.showPopover = showPopover
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
    const error = new APICallError({ message: "Quota used up", url: "", requestBodyValues: {} })
    act(() => {
      host = createReactShadowHost(
        <Provider store={store}>
          <TranslationError nodes={[]} error={error} />
        </Provider>,
        { position: "inline", inheritStyles: false },
      )
    })
    const link = document.createElement("a")
    link.href = "https://example.com/"
    link.append("Headline", host)
    link.addEventListener("click", followLink)
    const pageButton = document.createElement("button")
    pageButton.append("Page button")
    pageButton.addEventListener("click", pressPage)
    document.body.append(link, pageButton)
  })

  afterEach(() => {
    vi.useRealTimers()
    act(() => removeReactShadowHost(host))
    document.body.innerHTML = ""
    Reflect.deleteProperty(HTMLElement.prototype, "showPopover")
    vi.clearAllMocks()
  })

  const icon = () => host.shadowRoot!.querySelector<HTMLElement>("[data-slot='popover-trigger']")!
  const popup = () => host.shadowRoot!.querySelector("[data-slot='popover-content'][data-open]")

  /** A browser focuses the button under a press, unless the press is cancelled. */
  function mouseDown(target: Element) {
    if (fireEvent.mouseDown(target, { composed: true })) target.closest("button")?.focus()
  }

  /** All that a browser sends for one, in its order: the mouse's events come after the finger's. */
  function tap(target: Element) {
    const finger = { pointerType: "touch", button: 0, composed: true }
    const touches = [{ identifier: 1, target, clientX: 1, clientY: 1 }]
    fireEvent.pointerEnter(target, finger)
    fireEvent.pointerDown(target, finger)
    fireEvent.touchStart(target, { touches, changedTouches: touches, composed: true })
    fireEvent.pointerUp(target, finger)
    fireEvent.pointerLeave(target, finger)
    fireEvent.touchEnd(target, { touches: [], changedTouches: touches, composed: true })
    fireEvent.mouseEnter(target, { composed: true })
    fireEvent.mouseMove(target, { composed: true })
    mouseDown(target)
    fireEvent.mouseUp(target, { composed: true })
    fireEvent(
      target,
      new PointerEvent("click", { ...finger, detail: 1, bubbles: true, cancelable: true }),
    )
  }

  function letPass(ms: number) {
    act(() => {
      vi.advanceTimersByTime(ms)
    })
  }

  function clickWithMouse(target: Element) {
    const mouse = { pointerType: "mouse", button: 0, composed: true }
    fireEvent.pointerDown(target, mouse)
    mouseDown(target)
    fireEvent.pointerUp(target, mouse)
    fireEvent.mouseUp(target, { composed: true })
    fireEvent(
      target,
      new PointerEvent("click", { ...mouse, detail: 1, bubbles: true, cancelable: true }),
    )
  }

  it("opens on a tap and closes on the next, without opening the link", async () => {
    tap(icon())
    await waitFor(() => expect(popup()).toHaveTextContent("Quota used up"))

    tap(icon())
    await waitFor(() => expect(popup()).toBeNull())
    expect(followLink).not.toHaveBeenCalled()
  })

  it("closes on a tap elsewhere, which still does what it does on the page", async () => {
    tap(icon())
    await waitFor(() => expect(popup()).not.toBeNull())

    tap(screen.getByText("Page button"))

    await waitFor(() => expect(popup()).toBeNull())
    expect(pressPage).toHaveBeenCalledOnce()
  })

  it.each([0, PATIENT_CLICK_MS + 1])(
    "stays as hovering has it when a mouse clicks the icon after %i ms",
    (wait) => {
      vi.useFakeTimers()
      fireEvent.mouseEnter(icon())
      const opened = popup()
      expect(opened).not.toBeNull()

      letPass(wait)
      clickWithMouse(icon())
      letPass(PATIENT_CLICK_MS * 2)
      expect(popup()).toBe(opened)

      fireEvent.mouseLeave(icon(), { relatedTarget: document.body, clientX: 500, clientY: 500 })
      letPass(PATIENT_CLICK_MS * 2)
      expect(popup()).toBeNull()
    },
  )

  it.each<[string, () => Promise<void>]>([
    [
      "a mouse clicks the icon and leaves",
      async () => {
        fireEvent.mouseEnter(icon())
        clickWithMouse(icon())
        fireEvent.mouseLeave(icon(), { relatedTarget: document.body, clientX: 500, clientY: 500 })
      },
    ],
    [
      "Escape closes what hovering opened",
      async () => {
        fireEvent.mouseEnter(icon())
        fireEvent.keyDown(document.body, { key: "Escape" })
      },
    ],
    [
      "a finger opens it and closes it",
      async () => {
        tap(icon())
        await waitFor(() => expect(popup()!.contains(host.shadowRoot!.activeElement)).toBe(true))
        tap(icon())
      },
    ],
  ])("leaves the focus to the page when %s, so that Space scrolls", async (_name, use) => {
    await use()
    await waitFor(() =>
      expect(host.shadowRoot!.querySelector("[data-slot='popover-content']")).toBeNull(),
    )
    // Base UI hands the focus back just after the popup is gone.
    await act(async () => {})

    expect(host.shadowRoot!.activeElement).toBeNull()
  })

  it("opens for the keyboard, and Escape gives the focus back to the icon", async () => {
    icon().focus()
    expect(host.shadowRoot!.activeElement).toBe(icon())
    // What a browser sends for Enter or Space on a button.
    fireEvent.click(icon(), { detail: 0 })
    await waitFor(() => expect(popup()).not.toBeNull())
    await waitFor(() => expect(popup()!.contains(host.shadowRoot!.activeElement)).toBe(true))

    fireEvent.keyDown(host.shadowRoot!.activeElement!, { key: "Escape", composed: true })

    await waitFor(() => expect(popup()).toBeNull())
    await waitFor(() => expect(host.shadowRoot!.activeElement).toBe(icon()))
  })

  it("shows above the page, where a card can't cut it off", async () => {
    tap(icon())
    await waitFor(() => expect(popup()).not.toBeNull())

    const [layer] = showPopover.mock.contexts
    expect(layer).toHaveAttribute("popover", "manual")
    expect(layer!.contains(popup())).toBe(true)
  })
})
