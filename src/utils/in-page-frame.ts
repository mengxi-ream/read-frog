import { IN_PAGE_PANEL_PAGE } from "@/utils/in-page-panel"
import { IN_PAGE_POPUP_PAGE } from "@/utils/in-page-popup"
import { createLogger } from "@/utils/logging/logger"

const log = createLogger("in-page-frame")

/**
 * Posted into the window of an extension page the page's top frame shows in an iframe (the side
 * panel in a page, utils/in-page-panel.ts, and the popup in a page, utils/in-page-popup.ts) as it
 * loads, with the port everything else goes through. The page takes the first one whose token the
 * background gave it for its tab. The page's own scripts can't reach the frame's window (an
 * iframe in a closed shadow root is not among the page's `frames`), so only the shell gets a port
 * to it, as long as the frame never posts to its parent: that would hand the page the frame's
 * window in `event.source`.
 */
export const IN_PAGE_FRAME_HELLO = "read-frog:in-page-frame" as const

export interface InPageFrameHello {
  type: typeof IN_PAGE_FRAME_HELLO
  token: string
}

export function isInPageFrameHello(data: unknown): data is InPageFrameHello {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as { type?: unknown }).type === IN_PAGE_FRAME_HELLO &&
    typeof (data as { token?: unknown }).token === "string"
  )
}

export interface ShellConnection<Info> {
  info: Info
  port: MessagePort
}

/**
 * Waits for the shell's hello and takes the first that carries the token the background gave
 * this tab's frame, which `askHost` asks the background for. In a frame no shell made, as a
 * page's own frame of the extension's page, none does, and the page shows nothing. Where the
 * background has none open for the tab, as when the user closed it just as it was asked to show,
 * the shell opened this one with a token gone already: it asks the shell to take it off again.
 */
export function connectToShell<Info extends { token: string }>(
  askHost: () => Promise<Info | null>,
): Promise<ShellConnection<Info>> {
  return new Promise((resolve) => {
    const hellos: Array<{ token: string; port: MessagePort }> = []
    // Undefined until the background answers.
    let info: Info | null | undefined

    const settle = () => {
      if (info === undefined || hellos.length === 0) return
      if (info === null) {
        window.removeEventListener("message", handleHello)
        for (const { port } of hellos) {
          port.postMessage({ type: "close" })
          port.close()
        }
        return
      }
      const hello = hellos.find((candidate) => candidate.token === info?.token)
      if (!hello) return
      window.removeEventListener("message", handleHello)
      for (const other of hellos) {
        if (other !== hello) other.port.close()
      }
      resolve({ info, port: hello.port })
    }

    // Listening before anything is awaited: the shell says hello as the page loads.
    const handleHello = (event: MessageEvent) => {
      const port = event.ports[0]
      if (event.source !== window.parent || !isInPageFrameHello(event.data) || !port) return
      hellos.push({ token: event.data.token, port })
      settle()
    }
    window.addEventListener("message", handleHello)

    askHost().then(
      (answer) => {
        info = answer
        settle()
      },
      (error: unknown) => log.error("Could not ask which tab the frame is in", { error }),
    )
  })
}

/**
 * Whether this is an extension page the page's top frame shows. Firefox gives an extension page
 * in a web page's iframe no `tabs`, `windows`, `scripting` or `storage.session`, and in Safari
 * calling the first three takes the page down: the background does such things for it.
 */
export function isInPageFrame(): boolean {
  const path = globalThis.location?.pathname
  return path === IN_PAGE_PANEL_PAGE || path === IN_PAGE_POPUP_PAGE
}
