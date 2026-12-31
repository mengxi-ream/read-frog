import type { Browser } from "#imports"
import type { MangaReadRequest } from "@/utils/manga/protocol"
import { createLogger } from "@/utils/logging/logger"
import { MANGA_READ_PORT_NAME } from "@/utils/manga/protocol"
import { credentialsFor } from "./fetch-image"
import { addSessionRule, canSetRules } from "./session-rules"

const log = createLogger("background/manga/read-leave")

/**
 * The page has shown the picture, so its server, or the browser's cache, answers soon. Well within
 * the 30 s after which an idle background is stopped, and this with it.
 */
export const READ_LEAVE_MS = 10_000

type Rule = Parameters<typeof addSessionRule>[0]

/**
 * The rule that has the browser let `page` read the picture at `url`, in one tab; null where that
 * would let it read more. For as long as it stands the site's own scripts can read the picture
 * too, with the reader's cookies, so it must be one of the page's own site: as the background
 * tells sites apart, and by `domainType` as the browser does, who knows that "a.github.io" and
 * "b.github.io" are two.
 */
function readRule({ url, page }: MangaReadRequest, tabId: number | undefined): Rule | null {
  if (tabId === undefined || credentialsFor(url, page) !== "include") return null
  const { href } = new URL(url)
  // Wildcards in a filter: the rule would go for other addresses too.
  if (/[*^]/.test(href)) return null
  return {
    action: {
      type: "modifyHeaders",
      responseHeaders: [
        { header: "access-control-allow-origin", operation: "set", value: page },
        { header: "access-control-allow-credentials", operation: "set", value: "true" },
        // Firefox keeps an answer in its cache with the headers above, where the page could read
        // it ever after.
        { header: "cache-control", operation: "set", value: "no-store" },
      ],
    },
    condition: {
      urlFilter: `|${href}|`,
      isUrlFilterCaseSensitive: true,
      requestMethods: ["get"],
      resourceTypes: ["xmlhttprequest"],
      tabIds: [tabId],
      initiatorDomains: [new URL(page).hostname],
      domainType: "firstParty",
    },
  }
}

async function letRead(
  port: Browser.runtime.Port,
  request: MangaReadRequest,
  closed: Promise<void>,
) {
  let takeBack: (() => Promise<void>) | null = null
  try {
    const rule = canSetRules() ? readRule(request, port.sender?.tab?.id) : null
    takeBack = rule && (await addSessionRule(rule))
  } catch (error) {
    log.warn("Could not let a page read its picture", { error })
  }
  try {
    port.postMessage(takeBack !== null)
  } catch {
    // The page went away.
  }
  if (!takeBack) return
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    closed,
    new Promise((resolve) => {
      timer = setTimeout(resolve, READ_LEAVE_MS)
    }),
  ])
  clearTimeout(timer)
  await takeBack()
}

/**
 * The port a page reads a picture over that its server keeps from the background, as where the
 * reader passed a check whose cookie only the page has: the page asks for the picture itself, and
 * may read the answer while the port is open. So the leave ends with the page, too. False for a
 * port of something else.
 */
export function dispatchMangaReadPort(port: Browser.runtime.Port): boolean {
  if (port.name !== MANGA_READ_PORT_NAME) return false
  const closed = new Promise<void>((resolve) => {
    port.onDisconnect.addListener(() => resolve())
  })
  let asked = false
  port.onMessage.addListener((request: MangaReadRequest) => {
    if (asked) return
    asked = true
    void letRead(port, request, closed)
  })
  return true
}
