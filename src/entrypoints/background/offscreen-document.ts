import { browser } from "#imports"

/**
 * Chrome's offscreen document: an extension page with a DOM that the
 * background service worker does not have. Read-aloud plays speech in it,
 * Chat's `read_url` turns pages into text in it, and live captions capture a
 * tab's audio in it. Firefox has none: its background is a page with a DOM of
 * its own.
 *
 * Chrome allows one at a time, and fixes its reasons when it opens, so
 * whichever feature needs it first opens it for all of them. Opened for
 * AUDIO_PLAYBACK alone, Chrome would close it after 30 s without sound, in the
 * middle of a capture or a parse; the other reasons keep it open.
 */

const OFFSCREEN_DOCUMENT_PATH = "/offscreen.html" as const
const OFFSCREEN_DOCUMENT_URL = browser.runtime.getURL(OFFSCREEN_DOCUMENT_PATH)

const REASONS = ["AUDIO_PLAYBACK", "DOM_PARSER", "USER_MEDIA"]
const JUSTIFICATION =
  "Play synthesized speech away from webpage CSP media restrictions, turn the web pages the side panel's AI Chat reads into text, and capture a tab's audio for live captions."

interface ChromeRuntimeContext {
  contextType?: string
}

interface ChromeLike {
  runtime?: {
    getContexts?: (filter: {
      contextTypes: string[]
      documentUrls?: string[]
    }) => Promise<ChromeRuntimeContext[]>
  }
  offscreen?: {
    createDocument: (options: {
      url: string
      reasons: string[]
      justification: string
    }) => Promise<void>
  }
}

function getChromeLike(): ChromeLike {
  return (globalThis as { chrome?: ChromeLike }).chrome ?? {}
}

export function hasChromeOffscreenApi(): boolean {
  return typeof getChromeLike().offscreen?.createDocument === "function"
}

function isSingleOffscreenDocumentError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return (
    message.includes("Only a single offscreen document may be created") ||
    message.includes("already exists")
  )
}

/** The document was gone before a message to it arrived. */
export function isMissingReceiverError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return (
    message.includes("Could not establish connection") ||
    message.includes("Receiving end does not exist") ||
    message.includes("No response")
  )
}

/** The document closed while a message to it waited for its answer. */
export function isClosedMessageChannelError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return message.includes("message channel closed")
}

async function hasOffscreenDocument(): Promise<boolean> {
  const { runtime } = getChromeLike()
  if (!runtime?.getContexts) {
    return false
  }

  const contexts = await runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [OFFSCREEN_DOCUMENT_URL],
  })

  return contexts.some((context) => context.contextType === "OFFSCREEN_DOCUMENT")
}

let creating: Promise<void> | null = null

/** Makes sure the offscreen document is open, creating it if it is not. */
export async function ensureOffscreenDocument(): Promise<void> {
  if (await hasOffscreenDocument()) {
    return
  }

  if (creating) {
    return creating
  }

  creating = (async () => {
    const { offscreen } = getChromeLike()
    if (!offscreen?.createDocument) {
      throw new Error("Offscreen API is unavailable in this browser")
    }

    try {
      await offscreen.createDocument({
        url: OFFSCREEN_DOCUMENT_PATH,
        reasons: REASONS,
        justification: JUSTIFICATION,
      })
    } catch (error) {
      if (!isSingleOffscreenDocumentError(error)) {
        throw error
      }
    }
  })().finally(() => {
    creating = null
  })

  return creating
}
