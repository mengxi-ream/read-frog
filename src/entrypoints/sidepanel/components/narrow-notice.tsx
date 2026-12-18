import { IconArrowsHorizontal } from "@tabler/icons-react"
import { Button } from "@/components/ui/base-ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/base-ui/empty"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"

/**
 * Shown instead of the tools, and the rail, when the panel is narrower than they're built for.
 * Chrome and Edge stop their own panel at 360 px and 376 px; the panel in a page takes at most
 * two thirds of the window, so only a wider window widens it there
 * (content-runtime/side/in-page-panel.ts). That panel has its close button here then, with the
 * rail's out of sight.
 */
export function NarrowNotice({
  className,
  onClose,
}: {
  className?: string
  /** For the panel in a page, which has no close button of the browser's. */
  onClose?: () => void
}) {
  return (
    <Empty className={cn("px-4", className)}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <IconArrowsHorizontal className="size-6" />
        </EmptyMedia>
        <EmptyTitle>{i18n.t("sidePanel.tooNarrow.title")}</EmptyTitle>
        <EmptyDescription>
          {onClose
            ? i18n.t("sidePanel.tooNarrow.widenWindow")
            : i18n.t("sidePanel.tooNarrow.description")}
        </EmptyDescription>
      </EmptyHeader>
      {onClose && (
        <EmptyContent>
          <Button variant="outline" size="sm" onClick={onClose}>
            {i18n.t("sidePanel.close")}
          </Button>
        </EmptyContent>
      )}
    </Empty>
  )
}
