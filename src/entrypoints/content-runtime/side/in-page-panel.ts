import type { ContentScriptContext } from "#imports"
import type { Config } from "@/types/config/config"
import type {
  InPagePanelMessage,
  InPagePanelPush,
  InPagePanelShellMessage,
} from "@/utils/in-page-panel"
import { storage } from "#imports"
import { noteTouch, takeBack } from "@/utils/back-button"
import { parseConfig } from "@/utils/config/repair"
import { CONFIG_STORAGE_KEY } from "@/utils/constants/config"
import { PANEL_SELECTION_WINDOW_KEY } from "@/utils/content-runtime/parts"
import { IN_PAGE_PANEL_PAGE, IN_PAGE_PANEL_WIDTH_VAR } from "@/utils/in-page-panel"
import { createLogger } from "@/utils/logging/logger"
import { onMessage, sendMessage } from "@/utils/message"
import { PROTECTED_FRAME_HOST, PROTECTED_HOST_ATTRIBUTE } from "@/utils/select-all"
import { isPhoneOrTabletBrowser, isSidePanelEnabled } from "@/utils/side-panel"
import { clearPageSelection } from "../selection/clear-page-selection"
import {
  createExtensionFrame,
  EXTENSION_FRAME_CONNECT_TIMEOUT_MS,
  greetExtensionFrame,
  isSandboxedPage,
} from "./extension-frame"
import { layOutSheet, SHEET_CSS, SHEET_HOST_STYLE } from "./panel-sheet"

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
  /** Moves the page out of the panel's way. None on a phone, where the panel is over the page. */
  space: HTMLStyleElement | null
  port: MessagePort | null
  ready: boolean
  /** Handed over once the panel says it is ready. */
  queue: InPagePanelPush[]
  /** Takes the panel off if it never says it is ready. */
  connectTimer: ReturnType<typeof setTimeout>
  /** On a phone: what stops laying the sheet out, and what gives the Back button up. */
  stopLayout?: () => void
  releaseBack?: () => void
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
 * The page's selection, kept for the panel to read (`readPageState`) and taken off the page: on
 * a phone the system draws the selection's handles and menu over everything, the panel included.
 * A site that moves on by itself takes the selected text away, and the selection with it: the range
 * is empty then, as the one of a text box is from the start.
 */
function handOverSelection() {
  const selection = window.getSelection()
  const text = selection?.toString() ?? ""
  const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null
  const wasEmpty = range?.collapsed
  Object.defineProperty(globalThis, PANEL_SELECTION_WINDOW_KEY, {
    configurable: true,
    get: () => (range?.collapsed === wasEmpty ? text : ""),
  })
  clearPageSelection()
}

/** Whether the user asked for the page they were on again, rather than for another. */
function isReload(): boolean {
  const [navigation] = performance.getEntriesByType("navigation")
  return (navigation as PerformanceNavigationTiming | undefined)?.type === "reload"
}

/**
 * The side panel in the page (utils/in-page-panel.ts): an iframe of the panel's page fixed to the
 * window's right, in a closed shadow root under `<html>` after `<body>`. The background opens and
 * closes each tab's panel (background/in-page-panel.ts), and the user can drag its edge. On a phone
 * it is a sheet over the page instead (panel-sheet.ts), which the Back button closes.
 */
export function bindInPagePanel(ctx: ContentScriptContext): void {
  const isPhone = isPhoneOrTabletBrowser()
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
    if (isPhone) return
    dispatchingResize = true
    window.dispatchEvent(new Event("resize"))
    dispatchingResize = false
  }

  function applyWidth() {
    if (!panel?.space) return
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
    if (!panel) return
    const port = greetExtensionFrame(frame, token)
    if (!port) return
    panel.port?.close()
    panel.ready = false
    panel.port = port
    port.onmessage = (event: MessageEvent<InPagePanelMessage>) => {
      if (!panel || panel.port !== port) return
      if (event.data?.type === "ready") {
        if (panel.ready) return
        panel.ready = true
        clearTimeout(panel.connectTimer)
        const queued = panel.queue.splice(0)
        for (const push of queued) hand(push)
      } else if (event.data?.type === "close") {
        close()
      } else if (event.data?.type === "stay") {
        keepBack()
      } else if (event.data?.type === "touch") {
        noteTouch()
      }
    }
  }

  /** Back is the panel's: it closes what is open in it first, a menu, say, and then the panel. */
  function keepBack({ reopened = false } = {}) {
    if (!panel) return
    panel.releaseBack = takeBack(
      () => {
        if (panel?.ready && panel.port) {
          panel.port.postMessage({ type: "back" } satisfies InPagePanelShellMessage)
        } else {
          close()
        }
      },
      { reopened },
    )
  }

  function open(token: string, { reopened }: { reopened: boolean }) {
    if (panel) return
    if (isPhone) handOverSelection()
    const { host, shadow, frame } = createExtensionFrame({
      tag: HOST_TAG,
      page: IN_PAGE_PANEL_PAGE,
      hostStyle: [
        "display: block",
        "z-index: 2147483647",
        ...(isPhone
          ? SHEET_HOST_STYLE
          : [
              "position: fixed",
              "top: 0",
              "right: 0",
              "bottom: 0",
              `width: ${clampWidth(width)}px`,
            ]),
      ],
      css: isPhone ? SHEET_CSS : FRAME_CSS,
    })
    host.setAttribute(PROTECTED_HOST_ATTRIBUTE, PROTECTED_FRAME_HOST)
    frame.addEventListener("load", () => {
      if (panel?.frame === frame) connect(frame, panel.token)
    })
    if (!isPhone) {
      const edge = document.createElement("div")
      edge.className = "edge"
      shadow.insertBefore(edge, frame)
      bindResizing(edge, frame)
    }

    const space = isPhone ? null : document.createElement("style")
    spaceFor = spaceSelector()
    const connectTimer = setTimeout(() => {
      log.warn("The side panel did not show in the page")
      close()
    }, EXTENSION_FRAME_CONNECT_TIMEOUT_MS)
    panel = { token, host, frame, space, port: null, ready: false, queue: [], connectTimer }
    applyWidth()

    const slides = !reopened && !prefersReducedMotion()
    if (space) document.documentElement.append(space)
    document.documentElement.append(host)
    if (isPhone) {
      panel.stopLayout = layOutSheet({ host, shadow, frame, slide: slides, onTapBeside: close })
      keepBack({ reopened })
    } else if (slides) {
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
    const { host, space, port, connectTimer, stopLayout, releaseBack } = panel
    panel = null
    clearTimeout(connectTimer)
    keepAttached.disconnect()
    port?.close()
    stopLayout?.()
    host.remove()
    space?.remove()
    releaseBack?.()
    delete (globalThis as Record<string, unknown>)[PANEL_SELECTION_WINDOW_KEY]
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
  function matchTab({ reloaded = isReload() } = {}) {
    const asked = panel
    sendMessage("getInPagePanelToReopen", { reloaded }).then(
      (token) => {
        if (token && panel) {
          panel.token = token
        } else if (token && !isSandboxedPage()) {
          // A page it can't show in doesn't close the tab's panel.
          open(token, { reopened: true })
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
    if (panel.space && !panel.space.isConnected) document.documentElement.append(panel.space)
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

  if (isPhone) window.addEventListener("pointerup", noteTouch, { capture: true, passive: true })

  // The window's width changes what the panel may take; it keeps the width the user chose.
  window.addEventListener("resize", () => {
    if (!dispatchingResize) applyWidth()
  })

  // A printed page has no panel beside it.
  window.addEventListener("beforeprint", () => {
    if (!panel) return
    panel.host.style.setProperty("display", "none", "important")
    if (panel.space) panel.space.disabled = true
  })
  window.addEventListener("afterprint", () => {
    if (!panel) return
    panel.host.style.setProperty("display", "block", "important")
    if (panel.space) panel.space.disabled = false
  })

  onMessage("toggleInPagePanel", ({ data }) => {
    if (panel) {
      close()
      return "closed"
    }
    if (isSandboxedPage()) return "unavailable"
    open(data.token, { reopened: false })
    return "opened"
  })
  onMessage("showInPagePanel", ({ data }) => {
    if (!panel && isSandboxedPage()) return false
    open(data.token, { reopened: false })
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

  // The tab may have had it open on the page before, or as this one was reloaded: the background
  // says whether it opens again. A page back from the back/forward cache asks again: the tab's
  // panel may have been opened or closed on the pages in between. So does a page Chrome
  // prerendered, once it is shown: until then the tab doesn't count it as its page.
  if ((document as Document & { prerendering?: boolean }).prerendering === true) {
    document.addEventListener("prerenderingchange", () => matchTab(), { once: true })
  } else {
    matchTab()
  }
  window.addEventListener("pageshow", (event) => {
    // Back from the cache, not loaded again, though Edge still says "reload" of one that was once.
    if (event.persisted) matchTab({ reloaded: false })
  })
}
