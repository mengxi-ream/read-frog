// @vitest-environment jsdom
import type { PictureController, PictureSnapshot } from "../../controller"
import { cleanup, render, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { createSurface } from "../../surface"
import { PictureUi } from "../picture-ui"

const { phoneMock } = vi.hoisted(() => ({ phoneMock: vi.fn<() => boolean>() }))

vi.mock("@/utils/side-panel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/side-panel")>()),
  isPhoneOrTabletBrowser: phoneMock,
}))
vi.mock("@/components/providers/theme-provider", () => ({ useTheme: () => ({ theme: "light" }) }))

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
})

/** All the text a script of the page gets at. */
function readAsPage(root: Document | ShadowRoot = document): string {
  const inside = [...root.querySelectorAll("*")].flatMap((element) =>
    element.shadowRoot ? [readAsPage(element.shadowRoot)] : [],
  )
  const own = root instanceof Document ? root.body.textContent : root.textContent
  return [own, ...inside].join(" ")
}

// The background gets a picture with the reader's cookies, where the page's own copy is refused.
it.each([
  ["a computer", false],
  ["a phone", true],
])("keeps what a picture says from the page's scripts on %s", async (_name, isPhone) => {
  phoneMock.mockReturnValue(isPhone)
  const text = { id: 0, source: "A private word", text: "一句私密的话" }
  const slot = document.createElement("div")
  document.body.append(slot)
  const passages = { id: "picture-0", slot, texts: [text], picked: text, mark: slot }
  const surface = createSurface(null, () => {})
  const snapshot = {
    pictures: [],
    hasButtons: true,
    surface,
    plan: "ultra",
    dialog: null,
    card: passages,
    list: { ...passages, picked: null },
    menu: { image: document.createElement("img"), point: { x: 0, y: 0 }, wayIn: "popup" },
    picking: false,
  } as unknown as PictureSnapshot
  const controller = { subscribe: () => () => {}, getSnapshot: () => snapshot }
  render(<PictureUi controller={controller as unknown as PictureController} />)
  await waitFor(() => {
    const popovers = surface.root.querySelectorAll("[data-slot=popover-content]")
    expect(popovers).toHaveLength(isPhone ? 1 : 2)
    expect(surface.root.querySelectorAll("[aria-current]")).toHaveLength(isPhone ? 1 : 0)
    expect(surface.root.querySelector("[role=menuitem]")).not.toBeNull()
  })
  expect(surface.root.textContent).toContain(text.source)
  for (const word of [text.source, text.text]) expect(readAsPage()).not.toContain(word)
  expect(document.querySelector("[role=menuitem]")).toBeNull()
  surface.remove()
})
