import type { PageToolsExtensionMessage, PageToolsRequest } from "@read-frog/definitions"
import { EBOOK_BRIDGE_EXTENSION_SOURCE, PAGE_TOOLS_PROTOCOL_VERSION } from "@read-frog/definitions"
import { env } from "@/env"

// What a page of readfrog.app has the extension do on it (@read-frog/definitions,
// schemas/page-tools-bridge.ts), between the two scripts that do it. The guide script
// (entrypoints/guide.content) runs on the official sites only: it answers the page's
// handshake and alone hears its messages. The scan and the highlights are the content
// runtime's, which every page gets and which loads on its own, usually later. The two are
// bundled apart and share only the window of the extension's world, so what comes for a
// tool that is not there yet waits on it.

type RequestType = PageToolsRequest["type"]
type RequestOf<T extends RequestType> = Extract<PageToolsRequest, { type: T }>
export type PageMarksRequest = RequestOf<"pageMarks">
type Handler = (request: PageToolsRequest) => void

interface PageToolsInbox {
  waiting: PageToolsRequest[]
  handlers: Map<RequestType, Handler>
}

declare global {
  interface Window {
    __READ_FROG_PAGE_TOOLS__?: PageToolsInbox
  }
}

function inbox(): PageToolsInbox {
  window.__READ_FROG_PAGE_TOOLS__ ??= { waiting: [], handlers: new Map() }
  return window.__READ_FROG_PAGE_TOOLS__
}

/** Hands a page's request to what handles its type, now or once that is there. */
export function deliverPageToolsRequest(request: PageToolsRequest) {
  const { waiting, handlers } = inbox()
  const handler = handlers.get(request.type)
  if (handler) handler(request)
  else waiting.push(request)
}

/** Handles the page's requests of a type, those that waited first; the returned function stops. */
export function onPageToolsRequest<T extends RequestType>(
  type: T,
  handle: (request: RequestOf<T>) => void,
): () => void {
  const box = inbox()
  const handler = handle as Handler
  box.handlers.set(type, handler)
  const waited = box.waiting.filter((request) => request.type === type)
  box.waiting = box.waiting.filter((request) => request.type !== type)
  for (const request of waited) handler(request)
  return () => {
    if (box.handlers.get(type) === handler) box.handlers.delete(type)
  }
}

type MessageBody<T> = T extends PageToolsExtensionMessage
  ? Omit<T, "source" | "protocolVersion">
  : never

export function postToPage(message: MessageBody<PageToolsExtensionMessage>) {
  window.postMessage(
    {
      source: EBOOK_BRIDGE_EXTENSION_SOURCE,
      protocolVersion: PAGE_TOOLS_PROTOCOL_VERSION,
      ...message,
    },
    window.location.origin,
  )
}

export function isOfficialSitePage(): boolean {
  return window === window.top && env.WXT_OFFICIAL_SITE_ORIGINS.includes(window.location.origin)
}
