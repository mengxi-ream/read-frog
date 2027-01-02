// @vitest-environment jsdom
import { HotkeyManager } from "@tanstack/hotkeys"
import { cleanup, renderHook } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { createSurface } from "../image-translation/surface"
import { useOriginalShortcut } from "../original"

const C = { code: "KeyC", key: "C", altKey: true, shiftKey: true }

function press(target: EventTarget = document.body, init: KeyboardEventInit = C) {
  const event = new KeyboardEvent("keydown", {
    ...init,
    bubbles: true,
    cancelable: true,
    composed: true,
  })
  target.dispatchEvent(event)
  return event
}

const letGo = (init: KeyboardEventInit) =>
  document.body.dispatchEvent(new KeyboardEvent("keyup", { ...init, bubbles: true }))

async function bind(originalShortcut?: string) {
  const config = { ...DEFAULT_CONFIG, manga: { ...DEFAULT_CONFIG.manga, originalShortcut } }
  // The config atom reloads from storage once mounted.
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  const onHold = vi.fn<(held: boolean) => void>()
  const hook = renderHook(({ isTranslated }) => useOriginalShortcut(isTranslated, onHold), {
    initialProps: { isTranslated: true },
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  })
  return { ...hook, held: () => onHold.mock.calls.map(([isHeld]) => isHeld) }
}

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
  HotkeyManager.resetInstance()
  fakeBrowser.reset()
})

it.each([
  ["its letter", C],
  // All a Mac says where Command is one of the keys.
  ["a modifier", { code: "ShiftLeft", key: "Shift", altKey: true }],
])("holds from the press until %s comes up, however often the keys repeat", async (_, up) => {
  const { held } = await bind()
  expect(press().defaultPrevented).toBe(true)
  press(document.body, { ...C, repeat: true })
  expect(held()).toEqual([true])

  letGo({ code: "KeyX", key: "x" })
  expect(held()).toEqual([true])
  letGo(up)
  letGo({ code: "AltLeft", key: "Alt" })
  expect(held()).toEqual([true, false])
})

it("ends as another window takes the keys, and not as the focus moves in the page", async () => {
  const { held } = await bind()
  const link = document.body.appendChild(document.createElement("button"))
  link.focus()
  press(link)
  link.blur()
  expect(held()).toEqual([true])
  window.dispatchEvent(new Event("blur"))
  expect(held()).toEqual([true, false])
})

it("ends as the last translation goes, and leaves the keys to the site from then on", async () => {
  const { held, rerender } = await bind()
  press()
  rerender({ isTranslated: false })
  expect(held()).toEqual([true, false])
  expect(press().defaultPrevented).toBe(false)
  expect(held()).toEqual([true, false])
})

it("leaves the keys to a text field", async () => {
  const { held } = await bind()
  const field = document.body.appendChild(document.createElement("textarea"))
  field.focus()
  expect(press(field).defaultPrevented).toBe(false)
  expect(held()).toEqual([])
})

it("is heard with the focus in our own list or bar, which keep the other keys from the page", async () => {
  const { held, unmount } = await bind()
  const surface = createSurface(null, () => {})
  const button = surface.root.appendChild(document.createElement("button"))
  button.focus()
  expect(press(button, { code: "KeyC", key: "c" }).defaultPrevented).toBe(false)
  expect(held()).toEqual([])

  expect(press(button).defaultPrevented).toBe(true)
  press(button, { ...C, repeat: true })
  expect(held()).toEqual([true])
  letGo(C)
  expect(held()).toEqual([true, false])

  unmount()
  expect(press(button).defaultPrevented).toBe(false)
  expect(held()).toEqual([true, false])
  surface.remove()
})

it("does nothing once the reader cleared the key", async () => {
  const { held } = await bind("")
  expect(press().defaultPrevented).toBe(false)
  expect(held()).toEqual([])
})

it("is heard by manga pages and pictures on one page", async () => {
  const [first, second] = [await bind(), await bind()]
  press()
  letGo(C)
  expect([first.held(), second.held()]).toEqual([
    [true, false],
    [true, false],
  ])
})
