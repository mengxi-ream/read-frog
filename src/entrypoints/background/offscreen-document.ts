import { browser } from "#imports"

/**
 * Chrome's offscreen document: an extension page with a DOM that the
 * background service worker does not have. Read-aloud plays speech in it, and
 * Chat's `read_url` turns pages into text in it. Firefox has none: its
 * background is a page with a DOM of its own, where both happen instead.
 *
 * Chrome allows one at a time. Whichever feature needs it first creates it,
 * for its own reason, and the other uses it as it is. Chrome closes one made
 * for AUDIO_PLAYBACK after 30 s without sound; one made for DOM_PARSER stays
 * open. A feature that finds it gone creates it again.
 */

const OFFSCREEN_DOCUMENT_PATH = "/offscreen.html" as const
const OFFSCREEN_DOCUMENT_URL = browser.runtime.getURL(OFFSCREEN_DOCUMENT_PATH)

export type OffscreenReason = "AUDIO_PLAYBACK" | "DOM_PARSER"

const JUSTIFICATIONS: Record<OffscreenReason, string> = {
  AUDIO_PLAYBACK:
    "Play synthesized speech from extension context to avoid webpage CSP media restrictions.",
  DOM_PARSER: "Turn the web pages the side panel's AI Chat reads into text.",
}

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

/** Makes sure the offscreen document is open, creating it for `reason` if it is not. */
export async function ensureOffscreenDocument(reason: OffscreenReason): Promise<void> {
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
        reasons: [reason],
        justification: JUSTIFICATIONS[reason],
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
