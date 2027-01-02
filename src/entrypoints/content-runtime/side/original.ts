import type { HotkeyChord } from "@tanstack/hotkeys"
import { HotkeyManager, matchesKeyboardEvent } from "@tanstack/hotkeys"
import { useAtomValue } from "jotai"
import { useEffect, useEffectEvent } from "react"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { OVERLAY_HOST_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { getOriginalShortcut } from "@/utils/constants/manga"
import { isShortcutEmpty, isValidShortcut } from "@/utils/shortcut"

/**
 * Why a translated manga page or picture shows the site's own picture: `kept` since a click on its
 * eye, until the reader wants the translation again, or `held` only while the shortcut is down.
 * Null while it doesn't.
 */
export type Original = "kept" | "held" | null

const MODIFIER_KEYS = new Set(["Alt", "AltGraph", "Control", "Meta", "Shift"])

/** Hears the shortcut go down, and come up again or out of reach. */
function bindOriginalShortcut(shortcut: string, onHold: (held: boolean) => void): () => void {
  let hold: AbortController | null = null
  const end = () => {
    if (!hold) return
    hold.abort()
    hold = null
    onHold(false)
  }
  const start = ({ code }: KeyboardEvent) => {
    if (hold) return
    hold = new AbortController()
    const { signal } = hold
    window.addEventListener(
      "keyup",
      (event) => {
        // A Mac doesn't say that a key came up while Command is down, only that Command did.
        if (event.code === code || MODIFIER_KEYS.has(event.key)) end()
      },
      { capture: true, signal },
    )
    // Another window or a frame has the keys now, and hears them come up.
    window.addEventListener("blur", end, { signal })
    onHold(true)
  }
  const registration = HotkeyManager.getInstance().register(shortcut as HotkeyChord, start, {
    ignoreInputs: true,
    preventDefault: true,
    stopPropagation: true,
    // Manga pages and pictures each bind it, and a page may have both.
    conflictBehavior: "allow",
  })
  // Our bars, lists and cards keep their keys from the page, where the library listens, and it
  // takes the focus in a closed root for a text field. They have none.
  const startInOwnUi = (event: KeyboardEvent) => {
    const [target] = event.composedPath()
    if (!(target instanceof Element) || !target.hasAttribute(OVERLAY_HOST_ATTRIBUTE)) return
    if (!matchesKeyboardEvent(event, shortcut as HotkeyChord)) return
    event.preventDefault()
    event.stopPropagation()
    start(event)
  }
  window.addEventListener("keydown", startInOwnUi, true)
  return () => {
    registration.unregister()
    window.removeEventListener("keydown", startInOwnUi, true)
    end()
  }
}

/**
 * The shortcut that shows the originals for as long as it is held. Bound only while something on
 * the page is translated: elsewhere the keys are the site's.
 */
export function useOriginalShortcut(isTranslated: boolean, onHold: (held: boolean) => void) {
  const shortcut = getOriginalShortcut(useAtomValue(configFieldsAtomMap.manga))
  const hold = useEffectEvent(onHold)
  useEffect(() => {
    if (!isTranslated || isShortcutEmpty(shortcut) || !isValidShortcut(shortcut)) return undefined
    return bindOriginalShortcut(shortcut, (held) => hold(held))
  }, [isTranslated, shortcut])
}
