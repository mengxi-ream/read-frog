import type { PictureController, PictureSnapshot } from "../controller"
import { useState } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/base-ui/dropdown-menu"
import { isFocusOurs } from "@/utils/shadow-root"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { KindExplanation, KindIcon, kindName, KindPlanMark, KINDS } from "./kind"
import { useSurface } from "./use-surface"

/** The two kinds, where a finger asked for them: a phone has no pointer to bring buttons out. */
export function KindMenu({
  controller,
  snapshot,
}: {
  controller: PictureController
  snapshot: PictureSnapshot
}) {
  const { menu, plan } = snapshot
  const [last, setLast] = useState(menu)
  const surface = useSurface()
  if (menu !== null && menu !== last) setLast(menu)
  const shown = menu ?? last
  if (!shown) return null
  const { image, point, wayIn } = shown
  return (
    <DropdownMenu
      open={menu !== null}
      // A finger that closes it by tapping beside it doesn't also open the picture's link there.
      modal={isPhoneOrTabletBrowser()}
      onOpenChange={(open) => {
        if (!open) controller.closeMenu()
      }}
    >
      <DropdownMenuContent
        anchor={{ getBoundingClientRect: () => new DOMRect(point.x, point.y, 0, 0) }}
        container={surface}
        positionerClassName="z-2147483647"
        align="center"
        sideOffset={8}
        className="notranslate w-66"
        finalFocus={() => isFocusOurs(surface)}
      >
        {KINDS.map((kind) => (
          <DropdownMenuItem
            key={kind}
            className="cursor-pointer items-start gap-2 px-2 py-1.5"
            onClick={() => controller.start(image, kind, wayIn)}
          >
            <KindIcon kind={kind} className="mt-px size-4" />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="flex items-center gap-1.5 text-[13px] leading-4 font-medium">
                {kindName(kind)}
                <KindPlanMark kind={kind} plan={plan} />
              </span>
              <KindExplanation kind={kind} />
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
