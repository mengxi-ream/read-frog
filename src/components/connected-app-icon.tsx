import type { SaveDestination } from "@/types/config/connected-apps"
import { IconBookmarkPlus } from "@tabler/icons-react"
import ankiIcon from "@/assets/connected-apps/anki.png?url&no-inline"
import maimemoIcon from "@/assets/connected-apps/maimemo.png?url&no-inline"
import { normalizeLogoUrl } from "@/components/provider-icon"
import { cn } from "@/utils/styles/utils"

const APP_ICONS = { anki: ankiIcon, maimemo: maimemoIcon } as const

/** A destination's icon: the apps' own, and the bookmark the save button has always had for the Notebase. */
export function SaveDestinationIcon({
  destination,
  className,
}: {
  destination: SaveDestination
  className?: string
}) {
  if (destination === "notebase") return <IconBookmarkPlus className={className} aria-hidden />
  return (
    <img
      // Made absolute: in a web page, a bare path would load from the page's site.
      src={normalizeLogoUrl(APP_ICONS[destination])}
      alt=""
      aria-hidden
      draggable={false}
      className={cn("size-4 shrink-0 rounded-[3px] object-contain", className)}
    />
  )
}
