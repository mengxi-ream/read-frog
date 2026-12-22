import type { MangaSnapshot } from "../controller"
import { useSyncExternalStore } from "react"
import { getMangaController } from "../controller"

export function useMangaSnapshot(): MangaSnapshot {
  const controller = getMangaController()
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
}
