import type { Setter } from "jotai"
import type {
  ControlVisibility,
  PageControl,
  PageControlsVisibility,
} from "@/utils/control-visibility"
import { atom } from "jotai"
import {
  getConfigVisibility,
  getPhoneStart,
  readPhoneVisibility,
  watchPhoneVisibility,
  writePhoneVisibility,
} from "@/utils/control-visibility"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { configAtom, configFieldsAtomMap } from "./config"

/** Undefined until it is read, null where the background has not started it off. */
const phoneVisibilityAtom = atom<PageControlsVisibility | null | undefined>(undefined)
phoneVisibilityAtom.onMount = (set) => {
  let heard = false
  const unwatch = watchPhoneVisibility((visibility) => {
    heard = true
    set(visibility)
  })
  void readPhoneVisibility().then(
    (visibility) => {
      // What was written while this was read is the newer one.
      if (!heard) set(visibility)
    },
    () => {
      if (!heard) set(null)
    },
  )
  return unwatch
}

// Not shown before the phone has said, or a control hidden on it would flash as every page loads.
const NOT_READ: ControlVisibility = { visible: false, hiddenSites: [] }

function createControlVisibilityAtom(
  control: PageControl,
  writeToConfig: (set: Setter, patch: Partial<ControlVisibility>) => Promise<void>,
) {
  return atom(
    (get): ControlVisibility => {
      if (isPhoneOrTabletBrowser()) {
        const own = get(phoneVisibilityAtom)
        if (own === undefined) return NOT_READ
        if (own) return own[control]
      }
      return getConfigVisibility(get(configAtom), control)
    },
    async (get, set, patch: Partial<ControlVisibility>) => {
      if (!isPhoneOrTabletBrowser()) {
        await writeToConfig(set, patch)
        return
      }
      const stored = (await readPhoneVisibility()) ?? getPhoneStart(get(configAtom))
      const next = { ...stored, [control]: { ...stored[control], ...patch } }
      set(phoneVisibilityAtom, next)
      await writePhoneVisibility(next)
    },
  )
}

/**
 * Whether and where each control is hidden on this device: a computer's from the config, which
 * syncs; a phone's from what it keeps for itself (utils/control-visibility.ts). Read these and not
 * the config's own `visible` and lists of sites.
 */
export const controlVisibilityAtoms = {
  floatingButton: createControlVisibilityAtom("floatingButton", (set, { visible, hiddenSites }) =>
    set(configFieldsAtomMap.floatingButton, {
      ...(visible !== undefined && { visible }),
      ...(hiddenSites && { disabledFloatingButtonPatterns: hiddenSites }),
    }),
  ),
  selectionToolbar: createControlVisibilityAtom(
    "selectionToolbar",
    (set, { visible, hiddenSites }) =>
      set(configFieldsAtomMap.selectionToolbar, {
        ...(visible !== undefined && { visible }),
        ...(hiddenSites && { disabledSelectionToolbarPatterns: hiddenSites }),
      }),
  ),
}
