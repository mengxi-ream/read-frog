import type { SelectionSnapshot } from "./utils"
import type { ReadAloudSource } from "@/utils/read-aloud/language"
import { useAtomValue } from "jotai"
import { useEffect, useEffectEvent } from "react"
import {
  readAloudPickAtom,
  resolveSelectionLanguage,
} from "@/components/read-aloud-language/use-read-aloud-selection"
import { useTextToSpeech } from "@/hooks/use-text-to-speech"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { onMessage } from "@/utils/message"
import {
  createSelectionSession,
  findRecordedSelection,
  getSelectionReadAloudSource,
  selectionSessionAtom,
} from "./selection-toolbar/atoms"
import { buildContextSnapshot, readSelectionSnapshot, toComparableSelectionText } from "./utils"

// Firefox gives a menu only the first 16,384 characters of the browser's text
// for its selection.
const MENU_SELECTION_TEXT_MAX_LENGTH = 16_384

function isMenuSelection(selection: Selection, menuText: string) {
  const browserText = selection.toString()
  const comparableMenuText = toComparableSelectionText(menuText)
  return (
    toComparableSelectionText(browserText) === comparableMenuText ||
    toComparableSelectionText(browserText.slice(0, MENU_SELECTION_TEXT_MAX_LENGTH)) ===
      comparableMenuText
  )
}

/**
 * The selection the menu was opened on, read the way the toolbar reads it,
 * since the menu's text keeps furigana next to its base text and can be cut
 * short. Only while it is still that selection: the browser's text for it must
 * be the menu's. A selection made or changed since the menu opened is another
 * one, and null.
 */
function readMenuSelection(menuText: string): SelectionSnapshot | null {
  const selection = window.getSelection()
  if (!selection || !isMenuSelection(selection, menuText)) {
    return null
  }

  const snapshot = readSelectionSnapshot(selection)
  return snapshot?.text ? snapshot : null
}

let nextMenuReadKey = 0

/**
 * Hands `read` each Read aloud picked in the right-click menu: the menu's text, and whether the
 * menu was opened in a book section of the ebook reader. Returns how to stop.
 */
export type MenuReadAloudListener = (
  read: (selectionText: string, fromEbookSection?: boolean) => void,
) => () => void

/**
 * The background sends Read aloud to the frame the menu was opened in, or to the whole tab where
 * the browser names no frame. A menu opened in a book section of the ebook reader goes to the top
 * frame instead, marked `fromEbookSection`: its selection is the book's, not this frame's.
 */
const listenInThisFrame: MenuReadAloudListener = (read) =>
  onMessage("readAloudSelectionFromContextMenu", (message) => {
    read(message.data.selectionText, message.data.fromEbookSection)
  })

/**
 * Reads aloud the selection Read aloud was picked on in the right-click menu, as `listen` hands
 * it on: in this frame by default. The side panel, which has no content runtime, is handed it its
 * own way (sidepanel/use-menu-read-aloud.ts).
 */
export function useContextMenuReadAloud(listen: MenuReadAloudListener | null = listenInThisFrame) {
  const ttsConfig = useAtomValue(configFieldsAtomMap.tts)
  const selectionSession = useAtomValue(selectionSessionAtom)
  const pick = useAtomValue(readAloudPickAtom)
  const enableLLM = useAtomValue(configFieldsAtomMap.languageDetection).mode === "llm"
  const { play } = useTextToSpeech(ANALYTICS_SURFACE.CONTEXT_MENU)

  // A menu opened in a book section of the ebook reader was opened on that
  // frame's selection: whatever is selected in this frame is something else.
  const handleReadAloud = useEffectEvent((selectionText: string, fromEbookSection?: boolean) => {
    const menuSelection = fromEbookSection ? null : readMenuSelection(selectionText)
    const text = menuSelection?.text ?? selectionText
    // The menu's text is the toolbar's selection when they read the same: it
    // then reads in that selection's language, picked or found around it. A
    // selection the toolbar never recorded (one made with the keyboard, say)
    // is read from its own paragraph and page, as the speak key reads it. With
    // no selection left, this frame's text is its own paragraph, and a book
    // section's has neither a paragraph nor the reader page's language.
    const session =
      findRecordedSelection(selectionSession, text) ??
      (menuSelection && createSelectionSession(menuSelection, buildContextSnapshot(menuSelection)))
    const source: ReadAloudSource = session
      ? getSelectionReadAloudSource(session)
      : {
          key: `context-menu:${++nextMenuReadKey}`,
          text,
          origin: fromEbookSection ? { pageLanguage: null } : { paragraph: text },
        }
    const picked = pick?.key === source.key ? pick.language : null
    void play(text, ttsConfig, {
      language: () => resolveSelectionLanguage(source, picked, enableLLM),
    }).catch(() => {})
  })

  useEffect(() => {
    return listen?.((selectionText, fromEbookSection) =>
      handleReadAloud(selectionText, fromEbookSection),
    )
  }, [listen])
}
