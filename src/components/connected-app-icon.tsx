import type { SaveDestination } from "@/types/config/connected-apps"
import ankiIcon from "@/assets/connected-apps/anki.png?url&no-inline"
import maimemoIcon from "@/assets/connected-apps/maimemo.png?url&no-inline"
import readFrogIcon from "@/assets/icons/read-frog.png?url&no-inline"
import { normalizeLogoUrl } from "@/components/provider-icon"
import { cn } from "@/utils/styles/utils"

const DESTINATION_ICONS = {
  notebase: readFrogIcon,
  anki: ankiIcon,
  maimemo: maimemoIcon,
} as const

/** A destination's icon: Read Frog's for the Notebase, and each app's own. */
export function SaveDestinationIcon({
  destination,
  className,
}: {
  destination: SaveDestination
  className?: string
}) {
  return (
    <img
      // Made absolute: in a web page, a bare path would load from the page's site.
      src={normalizeLogoUrl(DESTINATION_ICONS[destination])}
      alt=""
      aria-hidden
      draggable={false}
      className={cn("size-4 shrink-0 rounded-[3px] object-contain", className)}
    />
  )
}
