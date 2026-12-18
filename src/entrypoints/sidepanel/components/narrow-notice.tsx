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
 * Shown instead of the tools when the panel is narrower than they're built for. Chrome and Edge
 * stop their own panel at 360 px and 376 px; the panel in a page takes at most two thirds of the
 * window, so a narrow window narrows it (content-runtime/side/in-page-panel.ts).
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
