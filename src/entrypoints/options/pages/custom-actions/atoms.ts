import type { ConnectedAppId, SaveDestination } from "@/types/config/connected-apps"
import type { ConnectedAppIntent, CustomActionEditorTab } from "@/utils/navigation"
import { atom } from "jotai"
import { requestEditorNavigationAtom } from "@/components/form/autosave-navigation"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"

const internalSelectedCustomActionIdAtom = atom<string | undefined>(undefined)

export const selectedCustomActionIdAtom = atom(
  (get) => {
    const selected = get(internalSelectedCustomActionIdAtom)

    if (selected) return selected

    return BUILT_IN_DICTIONARY_ACTION_ID
  },
  (get, set, newValue: string | undefined) => {
    if (get(internalSelectedCustomActionIdAtom) === newValue) return Promise.resolve(true)
    return set(requestEditorNavigationAtom, () => {
      set(internalSelectedCustomActionIdAtom, newValue)
    })
  },
)

/**
 * The editor remounts per action id, so the open tab lives here: switching actions keeps it.
 * Adding, duplicating or customizing an action resets it to "config", where the new copy is edited.
 */
export const customActionEditorTabAtom = atom<CustomActionEditorTab>("config")

/**
 * Which destination cards are open on the "Save to" tab. A card not listed is
 * open when it is the action's default destination.
 */
export const saveToCardsOpenAtom = atom<Partial<Record<SaveDestination, boolean>>>({})

/**
 * What a link to an app's card asked of it, for the card to do once. It comes
 * from a save button's menu, a failed save's toast, or the "Save to" tab's
 * Connect link, which leads to the card on the same page.
 */
export interface ConnectedAppLink {
  app: ConnectedAppId
  intent: ConnectedAppIntent | null
  /** The action the link came from. */
  actionId: string | null
}

export const connectedAppLinkAtom = atom<ConnectedAppLink | null>(null)

/**
 * The action an app was just turned on for by a link: its row in the app's
 * list stands out, and asks for a word field when Maimemo still needs one.
 */
export const justEnabledAppAtom = atom<{ app: ConnectedAppId; actionId: string } | null>(null)
