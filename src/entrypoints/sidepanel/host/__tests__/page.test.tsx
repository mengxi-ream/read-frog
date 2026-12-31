import type { ReactNode } from "react"
// @vitest-environment jsdom
import type { SidePanelToolRequest } from "../../tools"
import type { PanelTarget } from "../types"
import type { SelectionMenuAction } from "@/utils/context-menu"
import type { ShellConnection } from "@/utils/in-page-frame"
import type { InPagePanelHostInfo, InPagePanelPush } from "@/utils/in-page-panel"
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/base-ui/popover"
import { NO_HIGHLIGHTS } from "@/utils/chat/page-state"
import { connectToShell, IN_PAGE_FRAME_HELLO } from "@/utils/in-page-frame"
import { sendMessage } from "@/utils/message"
import { PanelHostContext } from "../context"
import {
  useActivePage,
  usePageSelection,
  usePanelReady,
  usePanelTarget,
  useRequestedTool,
} from "../hooks"
import { createPagePanelHost } from "../page"

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: any[]) => any>(),
  onMessage: vi.fn<(...args: any[]) => any>(() => () => {}),
}))

const info: InPagePanelHostInfo = {
  tabId: 7,
  windowId: 3,
  token: "the-token",
  page: { title: "Le Monde", url: "https://www.lemonde.fr/article" },
}

interface FakePort {
  postMessage: ReturnType<typeof vi.fn<(message: unknown) => void>>
  close: ReturnType<typeof vi.fn<() => void>>
  onmessage: ((event: MessageEvent) => void) | null
}

function fakePort(): FakePort {
  return {
    postMessage: vi.fn<(message: unknown) => void>(),
    close: vi.fn<() => void>(),
    onmessage: null,
  }
}

function sayHello(token: string, port: FakePort, source: Window | null = window.parent) {
  const event = new MessageEvent("message", { data: { type: IN_PAGE_FRAME_HELLO, token }, source })
  // jsdom has no MessagePort to put in the event's init.
  Object.defineProperty(event, "ports", { value: [port] })
  window.dispatchEvent(event)
}

function settled<T>(promise: Promise<T>) {
  let value: T | undefined
  void promise.then((result) => {
    value = result
  })
  return () => value
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

afterEach(() => {
  vi.mocked(sendMessage).mockReset()
})

describe("connectToShell", () => {
  it("takes the hello with the token the background gave the tab's panel, and closes the others", async () => {
    vi.mocked(sendMessage).mockResolvedValue(info)
    const page = fakePort()
    const notTheParent = fakePort()
    const shell = fakePort()

    const connection = settled(connectToShell(() => sendMessage("getInPagePanelHost")))
    sayHello("a-page-guessing", page)
    sayHello("the-token", notTheParent, null)
    await flush()
    expect(connection()).toBeUndefined()

    sayHello("the-token", shell)
    await flush()

    expect(sendMessage).toHaveBeenCalledWith("getInPagePanelHost")
    expect(connection()).toEqual({ info, port: shell })
    expect(page.close).toHaveBeenCalledOnce()
    expect(shell.close).not.toHaveBeenCalled()
  })

  it("keeps a hello that came before the background answered", async () => {
    let answer: (value: InPagePanelHostInfo) => void = () => {}
    vi.mocked(sendMessage).mockReturnValue(new Promise((resolve) => (answer = resolve)) as never)
    const shell = fakePort()

    const connection = settled(connectToShell(() => sendMessage("getInPagePanelHost")))
    sayHello("the-token", shell)
    await flush()
    expect(connection()).toBeUndefined()

    answer(info)
    await flush()
    expect(connection()).toEqual({ info, port: shell })
  })

  // The user closed the panel as a key or a question asked to show it: the shell opened this
  // one with the token the background had just let go of.
  it.each([
    ["before", true],
    ["after", false],
  ])(
    "asks the shell to take the panel off when the background has none open for the tab, hello %s its answer",
    async (_, helloFirst) => {
      let answer: (value: null) => void = () => {}
      vi.mocked(sendMessage).mockReturnValue(new Promise((resolve) => (answer = resolve)) as never)
      const shell = fakePort()

      const connection = settled(connectToShell(() => sendMessage("getInPagePanelHost")))
      if (helloFirst) sayHello("the-token", shell)
      answer(null)
      await flush()
      if (!helloFirst) sayHello("the-token", shell)
      await flush()

      expect(shell.postMessage).toHaveBeenCalledExactlyOnceWith({ type: "close" })
      expect(shell.close).toHaveBeenCalledOnce()
      expect(connection()).toBeUndefined()
    },
  )
})

describe("the panel in a page", () => {
  const tab: PanelTarget = { kind: "tab", tabId: 7, windowId: 3 }

  function host() {
    const port = fakePort()
    const panelHost = createPagePanelHost({
      info,
      port,
    } as unknown as ShellConnection<InPagePanelHostInfo>)
    const push = (pushed: InPagePanelPush) =>
      act(() =>
        port.onmessage?.(new MessageEvent("message", { data: { type: "push", push: pushed } })),
      )
    const wrapper = ({ children }: { children: ReactNode }) => (
      <PanelHostContext value={panelHost}>{children}</PanelHostContext>
    )
    return { port, panelHost, push, wrapper }
  }

  it("is the tab it was opened in, from its first render", () => {
    const { wrapper } = host()

    expect(renderHook(() => usePanelTarget(), { wrapper }).result.current).toEqual(tab)
  })

  it("hands each hook what the shell pushes for it", () => {
    const { panelHost, push, wrapper } = host()
    const follow = vi.fn<(text: string) => void>()
    const show = vi.fn<(request: SidePanelToolRequest) => void>()
    const handle = vi.fn<(action: SelectionMenuAction) => void>()
    renderHook(
      () => {
        usePageSelection(tab, follow)
        useRequestedTool(tab, show)
      },
      { wrapper },
    )
    panelHost.watchMenuAction(tab, handle)

    push({ kind: "selection", text: "aplomb" })
    push({ kind: "tool", request: { tool: "chat", via: "follow_up" } })
    push({ kind: "menuAction", action: { kind: "readAloud", selectionText: "panache" } })

    expect(follow).toHaveBeenCalledExactlyOnceWith("aplomb")
    expect(show).toHaveBeenCalledExactlyOnceWith({ tool: "chat", via: "follow_up" })
    expect(handle).toHaveBeenCalledExactlyOnceWith({ kind: "readAloud", selectionText: "panache" })
  })

  it("starts from the tab's page and follows it as the tab navigates, for Chat mounted later too", () => {
    const { push, wrapper } = host()
    const { result } = renderHook(() => useActivePage(tab), { wrapper })
    expect(result.current).toEqual({ tabId: 7, ...info.page })

    push({ kind: "page", page: { title: "Libération", url: "https://www.liberation.fr/" } })

    const liberation = { tabId: 7, title: "Libération", url: "https://www.liberation.fr/" }
    expect(result.current).toEqual(liberation)
    expect(renderHook(() => useActivePage(tab), { wrapper }).result.current).toEqual(liberation)
  })

  it("tells the shell when it can take pushes, and when the user closes it", () => {
    const { panelHost, port, wrapper } = host()

    renderHook(() => usePanelReady(tab), { wrapper })
    panelHost.close()

    expect(port.postMessage.mock.calls).toEqual([[{ type: "ready" }], [{ type: "close" }]])
  })

  it("closes what is open in it at Back, one at a time, before the panel", async () => {
    const { port } = host()
    const back = () =>
      act(async () => port.onmessage?.(new MessageEvent("message", { data: { type: "back" } })))
    render(
      <Popover>
        <PopoverTrigger>History</PopoverTrigger>
        <PopoverContent>Conversations</PopoverContent>
      </Popover>,
    )
    fireEvent.click(screen.getByText("History"))
    expect(screen.getByText("Conversations")).toBeInTheDocument()

    await back()
    expect(screen.queryByText("Conversations")).toBeNull()
    expect(port.postMessage).toHaveBeenLastCalledWith({ type: "stay" })

    await back()
    expect(port.postMessage).toHaveBeenLastCalledWith({ type: "close" })
  })

  // Edge gives Back to the frame the user touched last.
  it("hears Back itself in Edge on a phone, again after each thing it closed", async () => {
    const watchers: Array<{ onclose: (() => void) | null }> = []
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 10; K) EdgA/159.0.0.0" })
    vi.stubGlobal(
      "CloseWatcher",
      class {
        onclose: (() => void) | null = null
        constructor() {
          watchers.push(this)
        }
      },
    )
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    const { port } = host()
    const editor = document.createElement("textarea")
    editor.addEventListener("keydown", (event) => event.preventDefault())
    document.body.append(editor)
    editor.focus()

    watchers[0]!.onclose?.()
    expect(port.postMessage).not.toHaveBeenCalled()
    expect(watchers).toHaveLength(2)

    editor.remove()
    watchers[1]!.onclose?.()
    expect(port.postMessage).toHaveBeenCalledExactlyOnceWith({ type: "close" })
  })

  it("reads the page through the background, and takes a page it can't read as unreadable", async () => {
    const { panelHost } = host()
    vi.mocked(sendMessage).mockRejectedValue(new Error("No tab with id: 7"))

    await expect(panelHost.readPageState(7)).resolves.toEqual({
      readable: false,
      selection: "",
      highlights: NO_HIGHLIGHTS,
    })
    expect(sendMessage).toHaveBeenCalledWith("readInPagePanelPageState")
  })
})
