import type { PublicPath } from "wxt/browser"
import type { InPageFrameHello } from "@/utils/in-page-frame"
import { browser } from "#imports"
import { IN_PAGE_FRAME_HELLO } from "@/utils/in-page-frame"

/**
 * How long an extension page the page shows has to say it is there before the page gives up on
 * it and takes it off.
 */
export const EXTENSION_FRAME_CONNECT_TIMEOUT_MS = 5000

/**
 * A page its server sandboxes (`Content-Security-Policy: sandbox`, as raw.githubusercontent.com
 * does): an extension page in a frame there is sandboxed too and never shows. Pages opened from
 * files have no origin either, but can't be sandboxed.
 */
export function isSandboxedPage(): boolean {
  return window.origin === "null" && window.location.protocol !== "file:"
}

/**
 * An extension page the page shows (utils/in-page-frame.ts): an iframe of `page` in a closed
 * shadow root of `host`, which the page's scripts can't reach into. `hostStyle` is set inline and
 * important, against the page's own rules for its elements. Not selectable: in Chrome, the page's
 * select-all would tint the whole frame otherwise.
 */
export function createExtensionFrame({
  tag,
  page,
  hostStyle,
  css,
}: {
  tag: string
  page: PublicPath
  hostStyle: string[]
  css: string
}): { host: HTMLElement; shadow: ShadowRoot; frame: HTMLIFrameElement } {
  const host = document.createElement(tag)
  host.style.cssText = [
    "all: initial",
    ...hostStyle,
    "user-select: none",
    "-webkit-user-select: none",
  ]
    .map((declaration) => `${declaration} !important`)
    .join(";")

  const shadow = host.attachShadow({ mode: "closed" })
  const style = document.createElement("style")
  style.textContent = css
  const frame = document.createElement("iframe")
  frame.title = "Read Frog"
  frame.allow = "clipboard-write"
  frame.src = browser.runtime.getURL(page)
  shadow.append(style, frame)
  return { host, shadow, frame }
}

/**
 * Says hello to the extension page loaded in `frame`, with the token the background gave it, and
 * returns the port everything else goes through: again each time the page loads, as one that
 * loads anew has no port. Null while the frame has no window.
 */
export function greetExtensionFrame(frame: HTMLIFrameElement, token: string): MessagePort | null {
  if (!frame.contentWindow) return null
  const channel = new MessageChannel()
  const hello: InPageFrameHello = { type: IN_PAGE_FRAME_HELLO, token }
  frame.contentWindow.postMessage(hello, new URL(browser.runtime.getURL("/")).origin, [
    channel.port2,
  ])
  return channel.port1
}
