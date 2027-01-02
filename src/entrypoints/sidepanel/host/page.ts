import type { ConversationStore, PanelHost, PanelTarget } from "./types"
import type { ActivePage } from "@/utils/chat/page-state"
import type { ShellConnection } from "@/utils/in-page-frame"
import type {
  InPagePanelHostInfo,
  InPagePanelMessage,
  InPagePanelPush,
  InPagePanelShellMessage,
} from "@/utils/in-page-panel"
import { browser } from "#imports"
import { takeBackInFrame } from "@/utils/back-button"
import { NO_HIGHLIGHTS } from "@/utils/chat/page-state"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { toActivePage } from "../chat/use-active-page"

const log = createLogger("sidepanel/page-host")

type PushOf<K extends InPagePanelPush["kind"]> = Extract<InPagePanelPush, { kind: K }>

/**
 * Closes what is open over the panel, a menu, the history, a picture or a card, by the key that
 * closes each. Whether anything was.
 */
function closeTopLayer(): boolean {
  const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
  ;(document.activeElement ?? document.body).dispatchEvent(escape)
  return escape.defaultPrevented
}

/**
 * The panel in a page (utils/in-page-panel.ts), which belongs to the tab it was opened in. What
 * it can't ask the browser for from the page, the background does for it; what the page and the
 * background have for it, the shell hands over the port.
 */
export function createPagePanelHost({
  info,
  port,
}: ShellConnection<InPagePanelHostInfo>): PanelHost {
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
  const post = (message: InPagePanelMessage) => port.postMessage(message)
  port.onmessage = (event: MessageEvent<InPagePanelShellMessage>) => {
    if (event.data?.type === "back") post({ type: closeTopLayer() ? "stay" : "close" })
    if (event.data?.type !== "push") return
    const { push } = event.data
    if (push.kind === "page") page = toActivePage({ id: info.tabId, ...push.page })
    for (const listener of listeners) listener(push)
  }
  // Once the user touched the panel, Edge gives Back to this frame rather than to the page.
  const keepBack = () => {
    takeBackInFrame(() => {
      if (closeTopLayer()) keepBack()
      else post({ type: "close" })
    })
  }
  if (isPhoneOrTabletBrowser()) {
    keepBack()
    window.addEventListener("pointerup", () => post({ type: "touch" }), true)
  }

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
    watchMenuAction: (_target, handle) => watch("menuAction", (push) => handle(push.action)),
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
