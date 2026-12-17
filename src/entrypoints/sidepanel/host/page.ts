import type { ConversationStore, PanelHost, PanelTarget } from "./types"
import type { ActivePage } from "@/utils/chat/page-state"
import type {
  InPagePanelHostInfo,
  InPagePanelMessage,
  InPagePanelPush,
  InPagePanelShellMessage,
} from "@/utils/in-page-panel"
import { browser } from "#imports"
import { NO_HIGHLIGHTS } from "@/utils/chat/page-state"
import { isInPagePanelHello } from "@/utils/in-page-panel"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { toActivePage } from "../chat/use-active-page"

const log = createLogger("sidepanel/page-host")

export interface ShellConnection {
  info: InPagePanelHostInfo
  port: MessagePort
}

/**
 * Waits for the shell's hello (utils/in-page-panel.ts) and takes the first that carries the token
 * the background gave this tab's panel. In a frame no shell made, as a page's own frame of the
 * panel's page, none does, and the panel shows nothing.
 */
export function connectToShell(): Promise<ShellConnection> {
  return new Promise((resolve) => {
    const hellos: Array<{ token: string; port: MessagePort }> = []
    let info: InPagePanelHostInfo | null = null

    const settle = () => {
      const hello = info && hellos.find((candidate) => candidate.token === info?.token)
      if (!info || !hello) return
      window.removeEventListener("message", handleHello)
      for (const other of hellos) {
        if (other !== hello) other.port.close()
      }
      resolve({ info, port: hello.port })
    }

    // Listening before anything is awaited: the shell says hello as the page loads.
    const handleHello = (event: MessageEvent) => {
      const port = event.ports[0]
      if (event.source !== window.parent || !isInPagePanelHello(event.data) || !port) return
      hellos.push({ token: event.data.token, port })
      settle()
    }
    window.addEventListener("message", handleHello)

    sendMessage("getInPagePanelHost").then(
      (answer) => {
        info = answer
        settle()
      },
      (error: unknown) => log.error("Could not ask which tab the panel is in", { error }),
    )
  })
}

type PushOf<K extends InPagePanelPush["kind"]> = Extract<InPagePanelPush, { kind: K }>

/**
 * The panel in a page (utils/in-page-panel.ts), which belongs to the tab it was opened in. What
 * it can't ask the browser for from the page, the background does for it; what the page and the
 * background have for it, the shell hands over the port.
 */
export function createPagePanelHost({ info, port }: ShellConnection): PanelHost {
  const listeners = new Set<(push: InPagePanelPush) => void>()
  const watch = <K extends InPagePanelPush["kind"]>(kind: K, handle: (push: PushOf<K>) => void) => {
    const listener = (push: InPagePanelPush) => {
      if (push.kind === kind) handle(push as PushOf<K>)
    }
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  let page: ActivePage | null = toActivePage({ id: info.tabId, ...info.page })
  port.onmessage = (event: MessageEvent<InPagePanelShellMessage>) => {
    if (event.data?.type !== "push") return
    const { push } = event.data
    if (push.kind === "page") page = toActivePage({ id: info.tabId, ...push.page })
    for (const listener of listeners) listener(push)
  }
  const post = (message: InPagePanelMessage) => port.postMessage(message)

  const target: PanelTarget = { kind: "tab", tabId: info.tabId, windowId: info.windowId }

  const conversationStore: ConversationStore = {
    read: () => sendMessage("getInPagePanelChat"),
    keep: (chatId) => sendMessage("setInPagePanelChat", { chatId }),
    watch: (onChange) => watch("conversation", (push) => onChange(push.chatId)),
  }

  return {
    kind: "page",
    target: { get: () => target, subscribe: () => () => {} },
    readSide: async () => "right",
    watchActivePage: (_target, onChange) => {
      onChange(page)
      return watch("page", () => onChange(page))
    },
    // The tab the panel is in, which the background knows from the asking frame.
    readPageState: () =>
      sendMessage("readInPagePanelPageState").catch((error: unknown) => {
        log.warn("Could not read the page", { error })
        return { readable: false, selection: "", highlights: NO_HIGHLIGHTS }
      }),
    conversationStore: () => conversationStore,
    watchRequestedTools: (_target, show) => watch("tool", (push) => show(push.request)),
    watchPageSelection: (_target, follow) => watch("selection", (push) => follow(push.text)),
    // The shell keeps what it is to hand over until then.
    ready: () => post({ type: "ready" }),
    // Chromium's frame has the whole API, and a click in it is the user's own.
    requestSiteAccess:
      import.meta.env.BROWSER === "firefox" || import.meta.env.BROWSER === "safari"
        ? null
        : (origins) => browser.permissions.request({ origins }),
    close: () => post({ type: "close" }),
  }
}
