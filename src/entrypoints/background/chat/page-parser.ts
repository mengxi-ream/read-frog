import type { ReadablePage } from "@/utils/html-to-markdown"
import { PAGE_MAX_CHARS } from "@/utils/chat/read-page"
import { sendMessage } from "@/utils/message"
import {
  ensureOffscreenDocument,
  hasChromeOffscreenApi,
  isClosedMessageChannelError,
  isMissingReceiverError,
} from "../offscreen-document"

async function parseInOffscreenDocument(html: string, url: string): Promise<ReadablePage> {
  await ensureOffscreenDocument("DOM_PARSER")
  try {
    return await sendMessage("chatParseHtml", { html, url })
  } catch (error) {
    // A document read-aloud made closes after 30 s without sound, which can be
    // while this waits: it is opened again, once.
    if (!isMissingReceiverError(error) && !isClosedMessageChannelError(error)) throw error
    await ensureOffscreenDocument("DOM_PARSER")
    return await sendMessage("chatParseHtml", { html, url })
  }
}

/**
 * A fetched page's markup as text, where there is a DOM to parse it in. The
 * service worker of Chrome and Edge has none, so it is parsed in the offscreen
 * document. Firefox's background is a page, and parses it itself: the branch
 * is chosen when the extension is built, so Defuddle is in Firefox's
 * background only.
 */
export async function parseFetchedHtml(html: string, url: string): Promise<ReadablePage> {
  if (import.meta.env.BROWSER === "firefox") {
    const { htmlToReadablePage } = await import("@/utils/html-to-markdown")
    return await htmlToReadablePage(html, url, PAGE_MAX_CHARS)
  }
  if (!hasChromeOffscreenApi()) {
    throw new Error("This browser has no offscreen document to read web pages in")
  }
  return await parseInOffscreenDocument(html, url)
}
