// @vitest-environment jsdom
import { act, fireEvent, waitFor } from "@testing-library/react"
import { APICallError } from "ai"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { translateNodesBilingualMode } from "@/utils/host/translate/node-manipulation"
import { BUILT_IN_AI_REQUEST_ID_FIELD } from "@/utils/hosted-ai/request-id"
import {
  createReactShadowHost,
  removeReactShadowHost,
} from "@/utils/react-shadow-host/create-shadow-host"
import { TranslationError } from ".."

vi.mock("@/utils/host/translate/node-manipulation", () => ({
  translateNodesBilingualMode: vi.fn<() => Promise<void>>(async () => {}),
  translateNodeTranslationOnlyMode: vi.fn<() => Promise<void>>(async () => {}),
}))

const LEFT = { button: 0 }
const MIDDLE = { button: 1 }

describe("a translation error inside the page's link", () => {
  let host: HTMLElement
  const pageHandler = vi.fn<(event: Event) => void>()

  beforeEach(() => {
    const error = Object.assign(
      new APICallError({ message: "Request failed", url: "", requestBodyValues: {} }),
      { [BUILT_IN_AI_REQUEST_ID_FIELD]: "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b" },
    )
    const store = createStore()
    store.set(configAtom, DEFAULT_CONFIG)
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
    document.body.append(link)
    for (const type of ["click", "auxclick", "mouseup", "keydown"]) {
      link.addEventListener(type, pageHandler)
    }
  })

  afterEach(() => {
    act(() => removeReactShadowHost(host))
    document.body.innerHTML = ""
    vi.clearAllMocks()
  })

  const find = (selector: string) => host.shadowRoot!.querySelector(selector)!
  const press = (target: Element, type: string, init: MouseEventInit) =>
    fireEvent(
      target,
      new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, ...init }),
    )

  async function findPart(part: string): Promise<Element> {
    if (part === "retry button") return find("button")
    const icon = find("[data-slot='hover-card-trigger']")
    if (part === "error icon") return icon
    fireEvent.mouseEnter(icon)
    await waitFor(() => expect(find("[data-slot='hover-card-content']")).toBeTruthy())
    return find(`[data-slot='hover-card-content'] ${part === "copy button" ? "button" : "p"}`)
  }

  it.each(["retry button", "error icon", "popup text", "copy button"])(
    "keeps a press on the %s from opening the link",
    async (part) => {
      const target = await findPart(part)

      // False: the default, which is to open the link, was prevented.
      expect(press(target, "click", LEFT)).toBe(false)
      expect(press(target, "auxclick", MIDDLE)).toBe(false)
      press(target, "mouseup", MIDDLE)

      expect(pageHandler).not.toHaveBeenCalled()
    },
  )

  it("still retries", () => {
    press(find("button"), "click", LEFT)

    expect(translateNodesBilingualMode).toHaveBeenCalledOnce()
  })

  it.each(["Enter", " "])("keeps the key %j from the page, and lets it press the button", (key) => {
    // True: the default, which is to click the button, goes ahead.
    expect(fireEvent.keyDown(find("button"), { key, composed: true })).toBe(true)

    expect(pageHandler).not.toHaveBeenCalled()
  })

  it("leaves the page the events that open nothing", () => {
    press(find("button"), "mouseup", LEFT)
    fireEvent.keyDown(find("button"), { key: "Escape", composed: true })

    expect(pageHandler).toHaveBeenCalledTimes(2)
  })
})
