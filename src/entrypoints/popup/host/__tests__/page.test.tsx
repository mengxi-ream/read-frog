// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/base-ui/dropdown-menu"
import { sendMessage } from "@/utils/message"
import { createPagePopupHost, followPopupInPage } from "../page"

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: any[]) => Promise<unknown>>(),
}))

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.stubGlobal("ResizeObserver", ResizeObserverMock)
})

describe("the popup in a page", () => {
  // From the page's frame, `tabs` is missing in Firefox, and takes the page down in Safari.
  it("asks for its page's manga translation through the background, naming no tab", async () => {
    const host = createPagePopupHost({
      info: {
        tabId: 7,
        windowId: 3,
        windowType: "normal",
        url: "https://booklive.jp/bviewer/",
        pageTranslationEnabled: false,
        token: "token",
      },
      port: { postMessage: vi.fn<(message: unknown) => void>() } as unknown as MessagePort,
    })
    vi.mocked(sendMessage).mockResolvedValue({ available: true, enabled: false, adapted: false })

    await expect(host.getMangaTabState(7)).resolves.toEqual({
      available: true,
      enabled: false,
      adapted: false,
    })
    expect(sendMessage).toHaveBeenLastCalledWith("getOwnTabMangaState")
    await host.setMangaEnabled(7, true)
    expect(sendMessage).toHaveBeenLastCalledWith("setOwnTabMangaEnabled", { enabled: true })
  })

  it("leaves an Escape to a menu open in it, and asks the gear to close it on the next", async () => {
    const postMessage = vi.fn<(message: unknown) => void>()
    const { container } = render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>More</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Feature request</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    )
    followPopupInPage({ postMessage } as unknown as MessagePort, container)
    const item = await screen.findByRole("menuitem", { name: "Feature request" })

    act(() => {
      fireEvent.keyDown(item, { key: "Escape" })
    })
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    expect(postMessage).not.toHaveBeenCalledWith({ type: "close" })

    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(postMessage).toHaveBeenCalledWith({ type: "close" })
  })

  // Typing 日本 in the language search with an input method: Escape drops what is being typed.
  it("leaves an Escape that ends typing with an input method to it, as Chrome and Safari send it", () => {
    const postMessage = vi.fn<(message: unknown) => void>()
    const { container } = render(<input aria-label="Search languages" />)
    followPopupInPage({ postMessage } as unknown as MessagePort, container)
    const search = screen.getByRole("textbox", { name: "Search languages" })

    fireEvent.keyDown(search, { key: "Escape", isComposing: true })
    fireEvent.keyDown(search, { key: "Escape", keyCode: 229 })
    expect(postMessage).not.toHaveBeenCalledWith({ type: "close" })

    fireEvent.keyDown(search, { key: "Escape" })
    expect(postMessage).toHaveBeenCalledWith({ type: "close" })
  })
})
