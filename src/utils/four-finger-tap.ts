import { storage } from "#imports"

// On this phone, outside the config, which syncs: another phone of the reader's may be different.
// False once a four-finger tap has reached a page after all.
const TAKEN_KEY = "local:fourFingerTapTaken" as const

/** Whether the phone was found to keep gestures with three or more fingers for itself. */
export async function isFourFingerTapTaken(): Promise<boolean> {
  return (await storage.getItem<boolean>(TAKEN_KEY)) === true
}

/** Whether that was ever found, and the reader told: it is said once only. */
export async function wasFourFingerTapTaken(): Promise<boolean> {
  return (await storage.getItem<boolean>(TAKEN_KEY)) !== null
}

export async function keepFourFingerTapTaken(): Promise<void> {
  await storage.setItem(TAKEN_KEY, true)
}

/** Takes that back: a four-finger tap has reached a page. */
export async function keepFourFingerTapWorks(): Promise<void> {
  if (await isFourFingerTapTaken()) await storage.setItem(TAKEN_KEY, false)
}
