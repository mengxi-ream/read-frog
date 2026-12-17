import type { LanguageTag, NoteOriginInput } from "@read-frog/definitions"
import type { SurfaceByFeature } from "@/types/analytics"
import type { PageSource } from "@/utils/page-source"
import type { ReadAloudSource } from "@/utils/read-aloud/language"
import { atom } from "jotai"

export interface CustomActionRequest {
  actionId: string
  /**
   * The text the run was made from: as selected, or the reader's fix of it
   * once Regenerate ran on that. A card in a popover shows it until the reader
   * fixes it. The translation hub's cards don't: the hub shows the selection
   * once, above them.
   */
  selectionText: string
  /**
   * The text the action runs on: the selection without stray whitespace or
   * zero-width characters, or the reader's fix, trimmed.
   */
  cleanSelection: string
  contextText: string
  /** Where {{webTitle}}, {{webUrl}} and {{webContent}} come from. */
  page: PageSource
  /**
   * The language the answer is in, where it is not the extension's: the translation hub
   * answers in its own target language.
   */
  targetCode?: LanguageTag
  surface: SurfaceByFeature["custom_ai_action"]
  /**
   * Where the text came from, recorded with each note saved from the card;
   * read when the card opens. Null when the note gets no origin.
   */
  noteOrigin: NoteOriginInput | null
  /** The selection the card's speakers read in the language of. */
  readAloud: ReadAloudSource
  sessionKey: number
  rerunNonce: number
}

export const customActionRequestAtom = atom<CustomActionRequest | null>(null)
