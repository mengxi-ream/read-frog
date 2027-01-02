import type { Config } from "@/types/config/config"
import { z } from "zod"
import { storage } from "#imports"
import { isPhoneOrTabletBrowser } from "./side-panel"

/** The controls a reader can hide from web pages, on every site or on some. */
export type PageControl = "floatingButton" | "selectionToolbar"

export interface ControlVisibility {
  visible: boolean
  hiddenSites: string[]
}

export interface PhoneVisibility extends Record<PageControl, ControlVisibility> {
  /** The floating button stays out instead of hiding at the edge. */
  floatingButtonLocked: boolean
}

/** Whatever the config says: on a phone no pointer brings the button out from the edge. */
export const PHONE_STARTS_LOCKED = true

// A phone keeps its own answer, outside the config: the config syncs with the account and goes into
// exports and Google Drive, and a button hidden to make room on a phone is still wanted on the
// computer. What sync brings of the config's own values changes nothing on a phone.
const PHONE_VISIBILITY_KEY = "local:phoneControlVisibility" as const

const controlVisibilitySchema = z.object({
  visible: z.boolean(),
  hiddenSites: z.array(z.string()),
})
const phoneVisibilitySchema = z.object({
  floatingButton: controlVisibilitySchema,
  selectionToolbar: controlVisibilitySchema,
  floatingButtonLocked: z.boolean().default(PHONE_STARTS_LOCKED),
})

export function getConfigVisibility(
  config: Pick<Config, PageControl>,
  control: PageControl,
): ControlVisibility {
  return control === "floatingButton"
    ? {
        visible: config.floatingButton.visible,
        hiddenSites: config.floatingButton.disabledFloatingButtonPatterns,
      }
    : {
        visible: config.selectionToolbar.visible,
        hiddenSites: config.selectionToolbar.disabledSelectionToolbarPatterns,
      }
}

/** What a phone starts from. */
export function getPhoneStart(config: Pick<Config, PageControl>): PhoneVisibility {
  return {
    floatingButton: getConfigVisibility(config, "floatingButton"),
    selectionToolbar: getConfigVisibility(config, "selectionToolbar"),
    floatingButtonLocked: PHONE_STARTS_LOCKED,
  }
}

function parsePhoneVisibility(stored: unknown): PhoneVisibility | null {
  const parsed = phoneVisibilitySchema.safeParse(stored)
  return parsed.success ? parsed.data : null
}

/** What this phone keeps, or null before the background has started it off. */
export async function readPhoneVisibility(): Promise<PhoneVisibility | null> {
  return parsePhoneVisibility(await storage.getItem(PHONE_VISIBILITY_KEY))
}

export async function writePhoneVisibility(visibility: PhoneVisibility): Promise<void> {
  await storage.setItem(PHONE_VISIBILITY_KEY, visibility)
}

export function watchPhoneVisibility(
  onChange: (visibility: PhoneVisibility | null) => void,
): () => void {
  return storage.watch(PHONE_VISIBILITY_KEY, (stored) => onChange(parsePhoneVisibility(stored)))
}

/**
 * Starts this phone off with what its config says, once: what was hidden before phones kept their
 * own stays hidden. Before the first sync of a new install, so nothing a computer hid comes along.
 */
export async function startPhoneVisibility(config: Pick<Config, PageControl>): Promise<void> {
  if (!isPhoneOrTabletBrowser() || (await readPhoneVisibility())) return
  await writePhoneVisibility(getPhoneStart(config))
}

/** With the config reset on it, a phone shows again what it had hidden. */
export async function resetPhoneVisibility(defaults: Pick<Config, PageControl>): Promise<void> {
  if (isPhoneOrTabletBrowser()) await writePhoneVisibility(getPhoneStart(defaults))
}

/** Whether and where a control is hidden on this device. */
export async function readControlVisibility(
  control: PageControl,
  config: Pick<Config, PageControl>,
): Promise<ControlVisibility> {
  const own = isPhoneOrTabletBrowser() ? await readPhoneVisibility() : null
  return own?.[control] ?? getConfigVisibility(config, control)
}
