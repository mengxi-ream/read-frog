import type { LiveCaptionsLanguage } from "./protocol"
import { storage } from "#imports"

/** The language being spoken, as last chosen: a start by key or menu has nowhere to ask. */
export const liveCaptionsLanguage = storage.defineItem<LiveCaptionsLanguage>(
  "local:liveCaptionsLanguage",
  { fallback: "en" },
)
