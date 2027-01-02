// @vitest-environment jsdom
import type { PictureController, PictureSnapshot } from "../../controller"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { SelectionPopover } from "@/components/ui/selection-popover"
import { isPagePanelOpen, markPagePanelOpen } from "@/utils/page-panels"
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

/** One passage of a picture in its card and in the list, and the menu with the two kinds. */
async function openPassage(isPhone: boolean, passage: object, dir = "ltr") {
  phoneMock.mockReturnValue(isPhone)
  const text = { id: 0, ...passage }
  const slot = document.createElement("div")
  document.body.append(slot)
  const passages = { id: "picture-0", slot, texts: [text], dir, picked: text, mark: slot }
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
  const start = vi.fn<() => void>()
  const controller = { subscribe: () => () => {}, getSnapshot: () => snapshot, start }
  render(<PictureUi controller={controller as unknown as PictureController} />)
  await waitFor(() => {
    const popovers = surface.root.querySelectorAll("[data-slot=popover-content]")
    expect(popovers).toHaveLength(isPhone ? 1 : 2)
    expect(surface.root.querySelectorAll("[aria-current]")).toHaveLength(isPhone ? 1 : 0)
    expect(surface.root.querySelector("[role=menuitem]")).not.toBeNull()
  })
  return { surface, start }
}

// The background gets a picture with the reader's cookies, where the page's own copy is refused.
it.each([
  ["a computer", false],
  ["a phone", true],
])("keeps what a picture says from the page's scripts on %s", async (_name, isPhone) => {
  const text = { source: "A private word", text: "一句私密的话" }
  const { surface, start } = await openPassage(isPhone, text)
  expect(surface.root.textContent).toContain(text.source)
  for (const word of [text.source, text.text]) expect(readAsPage()).not.toContain(word)
  expect(document.querySelector("[role=menuitem]")).toBeNull()

  // The reader can select it all the same, to copy it.
  const spans = [...surface.root.querySelectorAll("span")]
  const texts = spans.filter(({ textContent }) => textContent === text.source)
  expect(texts).toHaveLength(2)
  for (const each of texts) expect(each.closest("[data-selectable]")).not.toBeNull()

  // A script may get hold of a node in there, and press or click it.
  for (const element of surface.root.querySelectorAll<HTMLElement>("[data-selectable] *")) {
    element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
  }
  expect(surface.root.querySelector("[data-selectable=on]")).toBeNull()
  surface.root.querySelector<HTMLElement>("[role=menuitem]")!.click()
  expect(start).not.toHaveBeenCalled()
  surface.remove()
})

it.each([
  ["a computer", false],
  ["a phone", true],
])("runs a translation the way of its language on %s", async (_name, isPhone) => {
  // By its first letter it would run from left to right.
  const text = { source: "Buy an iPhone", text: "iPhone للبيع" }
  const { surface } = await openPassage(isPhone, text, "rtl")
  const spans = [...surface.root.querySelectorAll("span")]
  const dirsOf = (words: string) =>
    spans.filter(({ textContent }) => textContent === words).map(({ dir }) => dir)
  expect(dirsOf(text.text)).toEqual(["rtl", "rtl"])
  expect(dirsOf(text.source)).toEqual(["auto", "auto"])
  surface.remove()
})

it.each([
  ["upgrade", { kind: "upgrade", translation: "standard", plan: "free" }],
  ["quota", { kind: "quota", plan: "ultra", limitPages: 10, resetAt: null, short: null }],
])("gives the focus back to the page once the %s dialog closes", async (_name, dialog) => {
  phoneMock.mockReturnValue(false)
  const box = document.createElement("textarea")
  document.body.append(box)
  box.focus()
  const surface = createSurface(null, () => {})
  let snapshot = { pictures: [], surface, plan: "free", dialog, picking: false }
  let changed = () => {}
  const closeDialog = () => {
    snapshot = { ...snapshot, dialog: null as never }
    changed()
  }
  const controller = {
    subscribe: (listener: () => void) => {
      changed = listener
      return () => {}
    },
    getSnapshot: () => snapshot,
    closeDialog,
  }
  render(<PictureUi controller={controller as unknown as PictureController} />)
  const host = (surface.root.getRootNode() as ShadowRoot).host
  await waitFor(() => expect(document.activeElement).toBe(host))
  act(closeDialog)
  await waitFor(() => expect(document.activeElement).toBe(box))
  surface.remove()
})

it.each(["card", "list"])("has the %s fade out where it was", async (kind) => {
  phoneMock.mockReturnValue(false)
  const slot = document.createElement("div")
  const beside = document.createElement("button")
  beside.toggleAttribute("data-list-button", true)
  beside.getBoundingClientRect = () =>
    beside.isConnected ? new DOMRect(300, 400, 100, 20) : new DOMRect()
  slot.append(beside)
  document.body.append(slot)
  const text = { id: 0, source: "Word", text: "词" }
  const passages = { id: "picture-0", slot, texts: [text], picked: text, mark: beside }
  const surface = createSurface(null, () => {})
  const closed = { pictures: [], surface, dialog: null, card: null, list: null, picking: false }
  let snapshot = { ...closed, [kind]: passages }
  let changed = () => {}
  const controller = {
    subscribe: (listener: () => void) => {
      changed = listener
      return () => {}
    },
    getSnapshot: () => snapshot,
  }
  render(<PictureUi controller={controller as unknown as PictureController} />)
  const popup = await waitFor(() => {
    const found = surface.root.querySelector("[data-slot=popover-content]")
    expect(found?.parentElement?.style.transform).toContain("300px")
    return found!
  })
  const place = popup.parentElement!.style.transform
  // jsdom has no animations: without one, it would be gone at once.
  popup.getAnimations = () => [{ finished: new Promise(() => {}) } as unknown as Animation]

  // The frame around the passage goes, or the picture's whole bar.
  beside.remove()
  snapshot = closed
  act(changed)
  await act(async () => window.dispatchEvent(new Event("resize")))
  expect(popup.isConnected).toBe(true)
  expect(popup.hasAttribute("data-closed")).toBe(true)
  expect(popup.parentElement!.style.transform).toBe(place)
  surface.remove()
})

it("has a phone's list take the place of a window, and give it up to what opens after", async () => {
  phoneMock.mockReturnValue(true)
  render(
    <SelectionPopover.Root defaultOpen anchor={{ x: 0, y: 0 }}>
      <SelectionPopover.Content>
        <SelectionPopover.Body>An answer</SelectionPopover.Body>
      </SelectionPopover.Content>
    </SelectionPopover.Root>,
  )
  expect(screen.queryByText("An answer")).not.toBeNull()

  const surface = createSurface(null, () => {})
  const text = { id: 0, source: "Word", text: "词" }
  const list = { id: "picture-0", slot: document.createElement("div"), texts: [text], picked: null }
  const snapshot = { pictures: [], surface, plan: "ultra", dialog: null, list, picking: false }
  const closeList = vi.fn<() => void>()
  const controller = { subscribe: () => () => {}, getSnapshot: () => snapshot, closeList }
  const { unmount } = render(<PictureUi controller={controller as unknown as PictureController} />)
  await waitFor(() => expect(screen.queryByText("An answer")).toBeNull())
  expect(isPagePanelOpen("pictureList")).toBe(true)
  expect(closeList).not.toHaveBeenCalled()

  markPagePanelOpen("selectionToolbar")()
  expect(closeList).toHaveBeenCalledOnce()
  unmount()
  expect(isPagePanelOpen("pictureList")).toBe(false)
  surface.remove()
})
