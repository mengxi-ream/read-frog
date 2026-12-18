import type { ContentScriptContext } from "#imports"
import type { Config } from "@/types/config/config"
import type {
  InPagePanelHello,
  InPagePanelMessage,
  InPagePanelPush,
  InPagePanelShellMessage,
} from "@/utils/in-page-panel"
import { browser, storage } from "#imports"
import { parseConfig } from "@/utils/config/repair"
import { CONFIG_STORAGE_KEY } from "@/utils/constants/config"
import {
  IN_PAGE_PANEL_HELLO,
  IN_PAGE_PANEL_PAGE,
  IN_PAGE_PANEL_WIDTH_VAR,
} from "@/utils/in-page-panel"
import { createLogger } from "@/utils/logging/logger"
import { onMessage, sendMessage } from "@/utils/message"
import { PROTECTED_FRAME_HOST, PROTECTED_HOST_ATTRIBUTE } from "@/utils/select-all"
import { isSidePanelEnabled } from "@/utils/side-panel"

const log = createLogger("content/in-page-panel")

const DEFAULT_WIDTH = 400
const MIN_WIDTH = 360
/** The share of the window the panel may take at most, so the page keeps the rest. */
const MAX_WINDOW_SHARE = 2 / 3
/** The width the user last dragged the panel to, on this device only. */
const WIDTH_KEY = "local:inPagePanelWidth"
const SLIDE_MS = 150

const HOST_TAG = "read-frog-side-panel"

const FRAME_CSS = `
.edge {
  position: absolute;
  inset: 0 auto 0 -3px;
  width: 6px;
  cursor: col-resize;
  touch-action: none;
  z-index: 1;
}
iframe {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  border-left: 1px solid rgb(127 127 127 / 0.25);
  box-sizing: border-box;
  color-scheme: light dark;
  background: Canvas;
}
`

interface OpenPanel {
  token: string
  host: HTMLElement
  frame: HTMLIFrameElement
  /** Moves the page out of the panel's way. */
  space: HTMLStyleElement
  port: MessagePort | null
  ready: boolean
  /** Handed over once the panel says it is ready. */
  queue: InPagePanelPush[]
}

function clampWidth(width: number): number {
  const max = Math.floor(window.innerWidth * MAX_WINDOW_SHARE)
  return Math.round(Math.max(Math.min(width, max), Math.min(MIN_WIDTH, max)))
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
}

/**
 * The element the panel's width is taken off. Padding on `<html>` keeps right-to-left pages in
 * place, where narrowing `<html>` moves them under the panel; a `<body>` fixed or absolutely
 * placed in the window doesn't move for it, so it gets the padding itself.
 */
function spaceSelector(): "html" | "body" {
  const position = document.body ? getComputedStyle(document.body).position : "static"
  return position === "fixed" || position === "absolute" ? "body" : "html"
}

function spaceCss(selector: "html" | "body", width: number): string {
  return `${selector}{padding-right:${width}px!important;box-sizing:border-box!important}html{${IN_PAGE_PANEL_WIDTH_VAR}:${width}px}:fullscreen:not(html){${IN_PAGE_PANEL_WIDTH_VAR}:0px}`
}

/**
 * The side panel in the page (utils/in-page-panel.ts): an iframe of the panel's page fixed to the
 * window's right, in a closed shadow root under `<html>` after `<body>`. The background opens and
 * closes each tab's panel (background/in-page-panel.ts), and the user can drag its edge.
 */
export function bindInPagePanel(ctx: ContentScriptContext): void {
  const extensionOrigin = new URL(browser.runtime.getURL("/")).origin
  let panel: OpenPanel | null = null
  let width = DEFAULT_WIDTH
  let spaceFor: "html" | "body" = "html"

  void storage.getItem<number>(WIDTH_KEY).then(
    (stored) => {
      if (typeof stored === "number" && Number.isFinite(stored)) width = stored
      if (panel) applyWidth()
    },
    (error: unknown) => log.warn("Could not read the panel's width", { error }),
  )

  // A page that measures its layout on `resize` sees the room it lost or got back.
  let dispatchingResize = false
  const announceResize = () => {
    dispatchingResize = true
    window.dispatchEvent(new Event("resize"))
    dispatchingResize = false
  }

  function applyWidth() {
    if (!panel) return
    const shown = clampWidth(width)
    panel.host.style.setProperty("width", `${shown}px`, "important")
    panel.space.textContent = spaceCss(spaceFor, shown)
  }

  function hand(push: InPagePanelPush) {
    if (!panel) return
    if (panel.ready && panel.port) {
      panel.port.postMessage({ type: "push", push } satisfies InPagePanelShellMessage)
    } else {
      panel.queue.push(push)
    }
  }

  function connect(frame: HTMLIFrameElement, token: string) {
    if (!panel || !frame.contentWindow) return
    panel.port?.close()
    panel.ready = false
    const channel = new MessageChannel()
    panel.port = channel.port1
    channel.port1.onmessage = (event: MessageEvent<InPagePanelMessage>) => {
      if (!panel || panel.port !== channel.port1) return
      if (event.data?.type === "ready") {
        if (panel.ready) return
        panel.ready = true
        const queued = panel.queue.splice(0)
        for (const push of queued) hand(push)
      } else if (event.data?.type === "close") {
        close()
      }
    }
    const hello: InPagePanelHello = { type: IN_PAGE_PANEL_HELLO, token }
    frame.contentWindow.postMessage(hello, extensionOrigin, [channel.port2])
  }

  function open(token: string, { slide }: { slide: boolean }) {
    if (panel) return
    const host = document.createElement(HOST_TAG)
    host.setAttribute(PROTECTED_HOST_ATTRIBUTE, PROTECTED_FRAME_HOST)
    // Inline and important, against the page's own rules for its elements. Not selectable: in
    // Chrome, the page's select-all would tint the whole frame otherwise.
    host.style.cssText = [
      "all: initial",
      "display: block",
      "position: fixed",
      "top: 0",
      "right: 0",
      "bottom: 0",
      `width: ${clampWidth(width)}px`,
      "z-index: 2147483647",
      "user-select: none",
      "-webkit-user-select: none",
    ]
      .map((declaration) => `${declaration} !important`)
      .join(";")

    const shadow = host.attachShadow({ mode: "closed" })
    const style = document.createElement("style")
    style.textContent = FRAME_CSS
    const edge = document.createElement("div")
    edge.className = "edge"
    const frame = document.createElement("iframe")
    frame.title = "Read Frog"
    frame.allow = "clipboard-write"
    frame.src = browser.runtime.getURL(IN_PAGE_PANEL_PAGE)
    // Again each time the panel's page loads: one that loads anew has no port.
    frame.addEventListener("load", () => {
      if (panel?.frame === frame) connect(frame, panel.token)
    })
    shadow.append(style, edge, frame)
    bindResizing(edge, frame)

    const space = document.createElement("style")
    spaceFor = spaceSelector()
    panel = { token, host, frame, space, port: null, ready: false, queue: [] }
    applyWidth()

    document.documentElement.append(space, host)
    if (slide && !prefersReducedMotion()) {
      host.style.setProperty("transform", "translateX(100%)", "important")
      // Styled out of view first, for the transition to start there.
      host.getBoundingClientRect()
      host.style.setProperty("transition", `transform ${SLIDE_MS}ms ease-out`, "important")
      host.style.setProperty("transform", "none", "important")
    }
    keepAttached.observe(document.documentElement, { childList: true })
    announceResize()
  }

  /** Takes the panel off the page, without telling the background. */
  function remove() {
    if (!panel) return
    const { host, space, port } = panel
    panel = null
    keepAttached.disconnect()
    port?.close()
    host.remove()
    space.remove()
  }

  function close() {
    if (!panel) return
    remove()
    announceResize()
    void sendMessage("inPagePanelClosed").catch((error: unknown) => {
      log.warn("Could not say the panel closed", { error })
    })
  }

  /**
   * Opens or takes off the panel, as the background has the tab's open or closed. A panel opened
   * while the background was asked is the user's latest, and stays.
   */
  function matchTab() {
    const asked = panel
    sendMessage("getInPagePanelToReopen").then(
      (token) => {
        if (token && panel) {
          panel.token = token
        } else if (token) {
          open(token, { slide: false })
        } else if (panel && panel === asked) {
          remove()
          announceResize()
        }
      },
      (error: unknown) => log.warn("Could not ask whether the tab's panel is open", { error }),
    )
  }

  // A page that rebuilds `<html>`'s children takes the panel with them.
  const keepAttached = new MutationObserver(() => {
    if (!panel) return
    if (!panel.space.isConnected) document.documentElement.append(panel.space)
    if (!panel.host.isConnected) document.documentElement.append(panel.host)
  })

  function bindResizing(edge: HTMLElement, frame: HTMLIFrameElement) {
    edge.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return
      event.preventDefault()
      edge.setPointerCapture(event.pointerId)
      // The frame would take the pointer's moves while it is over it.
      frame.style.pointerEvents = "none"
      const startX = event.clientX
      const startWidth = clampWidth(width)
      let frameRequest = 0
      const move = (moveEvent: PointerEvent) => {
        width = clampWidth(startWidth + startX - moveEvent.clientX)
        if (!frameRequest) {
          frameRequest = requestAnimationFrame(() => {
            frameRequest = 0
            applyWidth()
          })
        }
      }
      const end = () => {
        edge.removeEventListener("pointermove", move)
        edge.removeEventListener("pointerup", end)
        edge.removeEventListener("pointercancel", end)
        cancelAnimationFrame(frameRequest)
        frame.style.pointerEvents = ""
        applyWidth()
        announceResize()
        void storage.setItem(WIDTH_KEY, width).catch((error: unknown) => {
          log.warn("Could not keep the panel's width", { error })
        })
      }
      edge.addEventListener("pointermove", move)
      edge.addEventListener("pointerup", end)
      edge.addEventListener("pointercancel", end)
    })
  }

  // The window's width changes what the panel may take; it keeps the width the user chose.
  window.addEventListener("resize", () => {
    if (!dispatchingResize) applyWidth()
  })

  // A printed page has no panel beside it.
  window.addEventListener("beforeprint", () => {
    if (!panel) return
    panel.host.style.setProperty("display", "none", "important")
    panel.space.disabled = true
  })
  window.addEventListener("afterprint", () => {
    if (!panel) return
    panel.host.style.setProperty("display", "block", "important")
    panel.space.disabled = false
  })

  onMessage("toggleInPagePanel", ({ data }) => {
    if (panel) {
      close()
      return "closed"
    }
    open(data.token, { slide: true })
    return "opened"
  })
  onMessage("showInPagePanel", ({ data }) => {
    open(data.token, { slide: true })
    for (const push of data.pushes) hand(push)
    return true
  })
  onMessage("pushToInPagePanel", ({ data }) => hand(data))
  // The browser's own panel serves the tab's window now.
  onMessage("closeInPagePanel", () => {
    if (!panel) return
    remove()
    announceResize()
  })

  // Simple mode's switch for the side panel, turned off while the panel is open.
  const stopWatchingConfig = storage.watch<Config>(`local:${CONFIG_STORAGE_KEY}`, (config) => {
    if (panel && config && !isSidePanelEnabled(parseConfig(config).config)) close()
  })

  // The extension went away with its panel, and its background with it: nothing to tell.
  ctx.onInvalidated(() => {
    stopWatchingConfig()
    remove()
  })

  // Open again after the tab moved on from a page with it open. A page back from the
  // back/forward cache asks again: the tab's panel may have been opened or closed on the pages
  // in between. So does a page Chrome prerendered, once it is shown: until then the tab doesn't
  // count it as its page.
  if ((document as Document & { prerendering?: boolean }).prerendering === true) {
    document.addEventListener("prerenderingchange", matchTab, { once: true })
  } else {
    matchTab()
  }
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) matchTab()
  })
}
