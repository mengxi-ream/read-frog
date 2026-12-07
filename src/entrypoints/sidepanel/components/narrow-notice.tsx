import { IconArrowsHorizontal } from "@tabler/icons-react"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/base-ui/empty"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"

/**
 * Shown instead of the tools when the panel is narrower than they're built for. No browser
 * lets an extension set the panel's width; Chrome and Edge stop at 360 px and 376 px, but
 * Firefox lets its sidebar shrink to 200 px.
 */
export function NarrowNotice({ className }: { className?: string }) {
  return (
    <Empty className={cn("px-4", className)}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <IconArrowsHorizontal className="size-6" />
        </EmptyMedia>
        <EmptyTitle>{i18n.t("sidePanel.tooNarrow.title")}</EmptyTitle>
        <EmptyDescription>{i18n.t("sidePanel.tooNarrow.description")}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}
