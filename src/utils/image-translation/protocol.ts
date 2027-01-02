import type {
  ImageText,
  ImageTranslationKind,
  ImageTranslationPart,
  MangaQuotaExceededData,
  MangaUsage,
} from "@read-frog/api-contract"
import type { MangaReadFailure, MangaSourceRequest } from "@/utils/manga/protocol"

/**
 * The port one picture's translation runs over, from the click until its answer: closing it
 * cancels the translation. A page that can't have the background fetch its picture reads it
 * itself, and sends it over the same port.
 */
export const IMAGE_TRANSLATION_PORT_NAME = "image-translation"

export type ImageTranslationPortRequest =
  | {
      type: "translate"
      kind: ImageTranslationKind
      source: Exclude<MangaSourceRequest, { kind: "canvas" }>
      /** The colours behind the picture on its page, from the top down, the last one opaque. */
      behind: readonly string[]
      targetLanguage: string
    }
  /** Keeps a Chrome service worker awake while it waits for the API. */
  | { type: "ping" }

export type ImageTranslationFailure =
  | { kind: "signedOut" }
  /** The account's plan doesn't have this kind. */
  | { kind: "plan"; requiredPlan: "pro" | "ultra" }
  /** Not in the beta. */
  | { kind: "restricted" }
  | { kind: "quota"; data: MangaQuotaExceededData }
  | { kind: "credit"; resetAt: string | null }
  /** Animated, an SVG, or a file the server can't read: asking again gives the same. */
  | { kind: "unsupported" }
  /** The models won't work on it: asking again gives the same. */
  | { kind: "refused" }
  /** The background couldn't get the picture that way: the page may have another. */
  | ({ kind: "unreadable" } & MangaReadFailure)
  /** The server had no room for it in half a minute. */
  | { kind: "busy" }
  | { kind: "timeout" }
  | { kind: "failed" }

/** A place in a passage's box, from its middle and before it is turned. */
export interface PassageBar {
  left: number
  top: number
  right: number
  bottom: number
}

/** `bars`: where the passage's letters would be lost in what the picture shows there. */
export type PictureText = ImageText & { bars?: PassageBar[] }

type ImageTranslationAnswer = Exclude<ImageTranslationPart, { type: "done" }>

/** What a picture's translation is: its passages, or the whole picture drawn again. */
export type ImageTranslationResult =
  | Exclude<ImageTranslationAnswer, { type: "translated" }>
  | (Extract<ImageTranslationAnswer, { type: "translated" }> & { texts: PictureText[] })

export type ImageTranslationPortResponse =
  /** `isSeeThrough`: it is a translation of the picture on the colours behind it. */
  | { type: "result"; result: ImageTranslationResult; isSeeThrough: boolean }
  | { type: "failure"; failure: ImageTranslationFailure }

/** How long the background keeps a plan, before it asks the server again. */
export const IMAGE_TRANSLATION_PLAN_TTL_MS = 10 * 60_000

/** The account's plan, and when the server said so; no plan for someone who isn't signed in. */
export interface ImageTranslationPlan {
  plan: MangaUsage["plan"] | null
  askedAt: number
}
