import type { LanguageTag } from "@read-frog/definitions"
import type { MangaCaptureMethod } from "../manga/capture"
import type {
  ImageTranslationKind,
  ImageTranslationResult,
} from "@/utils/image-translation/contract"
import type {
  ImageTranslationFailure,
  ImageTranslationPortRequest,
  ImageTranslationPortResponse,
} from "@/utils/image-translation/protocol"
import { browser } from "#imports"
import { IMAGE_TRANSLATION_PORT_NAME } from "@/utils/image-translation/protocol"
import { captureMangaPage } from "../manga/capture"

/** More often than the half minute after which Chrome stops an idle service worker. */
const PING_MS = 20_000

export type PictureAnswer =
  | { result: ImageTranslationResult }
  | { failure: ImageTranslationFailure }

/** A port that answers one request at a time, and `failed` once it is gone. */
function openPort(signal: AbortSignal) {
  const port = browser.runtime.connect({ name: IMAGE_TRANSLATION_PORT_NAME })
  let settle: ((answer: PictureAnswer) => void) | null = null
  let isGone = false
  const answer = (message: PictureAnswer) => {
    settle?.(message)
    settle = null
  }
  const lost = () => {
    isGone = true
    answer({ failure: { kind: "failed" } })
  }
  port.onMessage.addListener((message: ImageTranslationPortResponse) =>
    answer(message.type === "result" ? { result: message.result } : { failure: message.failure }),
  )
  port.onDisconnect.addListener(lost)
  const post = (message: ImageTranslationPortRequest) => {
    try {
      port.postMessage(message)
    } catch {
      lost()
    }
  }
  const ping = setInterval(() => post({ type: "ping" }), PING_MS)
  const close = () => {
    clearInterval(ping)
    port.disconnect()
    lost()
  }
  signal.addEventListener("abort", close, { once: true })
  return {
    ask: (message: ImageTranslationPortRequest) =>
      new Promise<PictureAnswer>((resolve) => {
        settle = resolve
        if (isGone) lost()
        else post(message)
      }),
    close,
  }
}

/**
 * Has a picture translated: its file is fetched by the background or, where its server doesn't
 * give it to that, read by the page. What it answers once `signal` is aborted means nothing.
 */
export async function translateImage(
  image: HTMLImageElement,
  kind: ImageTranslationKind,
  targetLanguage: LanguageTag,
  signal: AbortSignal,
): Promise<PictureAnswer> {
  // One the reader points at may still be on its way.
  if (!image.complete) await image.decode().catch(() => {})
  if (signal.aborted) return { failure: { kind: "failed" } }
  const port = openPort(signal)
  try {
    let method: MangaCaptureMethod | null = null
    let failure: Extract<ImageTranslationFailure, { kind: "unreadable" }> | null = null
    for (;;) {
      const refused = failure?.reason === "refused"
      const capture = await captureMangaPage(image, method, refused)
      if (signal.aborted) return { failure: { kind: "failed" } }
      if (capture.kind !== "source" || capture.source.kind === "canvas") {
        // Why the background couldn't get it says more than that the page can't either.
        const { reason, status } =
          failure ??
          (capture.kind === "unreadable" ? capture : { reason: "unusable", status: null })
        return { failure: { kind: "unreadable", reason, status } }
      }
      const { source } = capture
      const answer = await port.ask({ type: "translate", kind, source, targetLanguage })
      if ("result" in answer || answer.failure.kind !== "unreadable") return answer
      failure ??= answer.failure
      method = capture.method
      if (method === "pixels") return { failure }
    }
  } finally {
    port.close()
  }
}
