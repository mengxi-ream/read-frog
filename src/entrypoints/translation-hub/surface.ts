import type { SurfaceByFeature } from "@/types/analytics"
import { createContext } from "react"
import { ANALYTICS_SURFACE } from "@/types/analytics"

/**
 * Where the hub's input and cards are on screen, for analytics: the hub page, or the side
 * panel, which shows the same components. A host other than the hub page provides its own.
 */
export const TranslationHubSurfaceContext = createContext<SurfaceByFeature["translation_hub"]>(
  ANALYTICS_SURFACE.TRANSLATION_HUB,
)
