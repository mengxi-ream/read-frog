import { browser } from "#imports"
import { MANGA_READ_PORT_NAME } from "@/utils/manga/protocol"

/**
 * Runs `ask`, a request for the picture at `url`, while the background has the browser let this
 * page read the answer (background/manga/read-leave.ts); null, and nothing asked, where it
 * doesn't. The leave is given back as soon as the answer begins: the browser has looked at its
 * headers by then, and the rest of the file comes without it.
 */
export async function whileLetRead(
  url: string,
  ask: () => Promise<Response>,
  signal: AbortSignal,
): Promise<Response | null> {
  const port = browser.runtime.connect({ name: MANGA_READ_PORT_NAME })
  try {
    const may = await new Promise<boolean>((resolve) => {
      port.onMessage.addListener((answer: unknown) => resolve(answer === true))
      port.onDisconnect.addListener(() => resolve(false))
      signal.addEventListener("abort", () => resolve(false), { once: true })
      port.postMessage({ url, page: window.location.origin })
    })
    return may ? await ask() : null
  } finally {
    port.disconnect()
  }
}
