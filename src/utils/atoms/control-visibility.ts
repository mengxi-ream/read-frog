import type { Getter, Setter } from "jotai"
import type { ControlVisibility, PageControl, PhoneVisibility } from "@/utils/control-visibility"
import { atom } from "jotai"
import {
  getConfigVisibility,
  getPhoneStart,
  PHONE_STARTS_LOCKED,
  readPhoneVisibility,
  watchPhoneVisibility,
  writePhoneVisibility,
} from "@/utils/control-visibility"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { configAtom, configFieldsAtomMap } from "./config"

/** Undefined until it is read, null where the background has not started it off. */
const phoneVisibilityAtom = atom<PhoneVisibility | null | undefined>(undefined)
/** Goes up with each change, also this page's own: one made while the answer is read is newer. */
let version = 0
phoneVisibilityAtom.onMount = (set) => {
  const unwatch = watchPhoneVisibility((visibility) => {
    version++
    set(visibility)
  })
  const read = async () => {
    const readVersion = version
    try {
      const visibility = await readPhoneVisibility()
      if (readVersion === version) set(visibility)
    } catch {
      set((current) => current ?? null)
    }
  }
  // Firefox keeps a page for Back, and tells it nothing of what changes in the meantime.
  const readOnReturn = () => {
    if (document.visibilityState === "visible") void read()
  }
  void read()
  document.addEventListener("visibilitychange", readOnReturn)
  return () => {
    unwatch()
    document.removeEventListener("visibilitychange", readOnReturn)
  }
}

/** From what is stored: a page kept for Back can have an old answer. */
async function updatePhone(
  get: Getter,
  set: Setter,
  update: (stored: PhoneVisibility) => Partial<PhoneVisibility>,
) {
  const stored = (await readPhoneVisibility()) ?? getPhoneStart(get(configAtom))
  const next = { ...stored, ...update(stored) }
  version++
  set(phoneVisibilityAtom, next)
  await writePhoneVisibility(next)
}

type VisibilityPatch =
  | Partial<ControlVisibility>
  /** On a phone, from what is stored: a page kept for Back can have an old list. */
  | ((current: ControlVisibility) => Partial<ControlVisibility>)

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
    async (get, set, patch: VisibilityPatch) => {
      const patchOf = (current: ControlVisibility) =>
        typeof patch === "function" ? patch(current) : patch
      if (!isPhoneOrTabletBrowser()) {
        await writeToConfig(set, patchOf(getConfigVisibility(get(configAtom), control)))
        return
      }
      await updatePhone(get, set, (stored) => ({
        [control]: { ...stored[control], ...patchOf(stored[control]) },
      }))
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

/**
 * Whether the floating button stays out instead of hiding at the edge: on a computer in the config,
 * which syncs, on a phone in what it keeps for itself. Read this and not the config's own `locked`.
 */
export const floatingButtonLockedAtom = atom(
  (get): boolean =>
    isPhoneOrTabletBrowser()
      ? (get(phoneVisibilityAtom)?.floatingButtonLocked ?? PHONE_STARTS_LOCKED)
      : get(configFieldsAtomMap.floatingButton).locked,
  async (get, set, locked: boolean) => {
    if (isPhoneOrTabletBrowser()) {
      await updatePhone(get, set, () => ({ floatingButtonLocked: locked }))
    } else {
      await set(configFieldsAtomMap.floatingButton, { locked })
    }
  },
)
