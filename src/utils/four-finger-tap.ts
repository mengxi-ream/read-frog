import { storage } from "#imports"

// On this phone, outside the config, which syncs: another phone of the reader's may be different.
const TAKEN_KEY = "local:fourFingerTapTaken" as const

/** Whether the phone was found to keep gestures with three or more fingers for itself. */
export async function isFourFingerTapTaken(): Promise<boolean> {
  return (await storage.getItem<boolean>(TAKEN_KEY)) === true
}

export async function keepFourFingerTapTaken(): Promise<void> {
  await storage.setItem(TAKEN_KEY, true)
}
