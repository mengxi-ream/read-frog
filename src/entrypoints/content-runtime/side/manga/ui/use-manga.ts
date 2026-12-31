import type { MangaSnapshot } from "../controller"
import { useSyncExternalStore } from "react"
import { getMangaController } from "../controller"

export function useMangaSnapshot(): MangaSnapshot {
  const controller = getMangaController()
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
}

/**
 * One of the snapshot's switches, for what shows no more of it than that: a new snapshot comes
 * with all that happens to a page.
 */
export function useMangaSwitch(name: "available" | "enabled" | "hint" | "asking"): boolean {
  const controller = getMangaController()
  const getSwitch = () => controller.getSnapshot()[name]
  return useSyncExternalStore(controller.subscribe, getSwitch, getSwitch)
}
