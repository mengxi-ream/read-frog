import type { ReactNode } from "react"
import type { SurfaceByFeature } from "@/types/analytics"
import { IconChevronDown, IconChevronUp } from "@tabler/icons-react"
import { Activity, useState } from "react"
import { Button } from "@/components/ui/base-ui/button"
import { ScrollArea } from "@/components/ui/base-ui/scroll-area"
import { Separator } from "@/components/ui/base-ui/separator"
import { cn } from "@/utils/styles/utils"
import { CopyButton } from "./copy-button"
import { SpeakButton } from "./speak-button"

interface SelectionSourceContentProps {
  text: string | null | undefined
  defaultExpanded?: boolean
  emptyPlaceholder?: string
  separatorClassName?: string
  /** More buttons, after the copy and speak buttons. */
  actions?: ReactNode
  /** Shown in place of the text and its buttons, such as an editor of the text. */
  editor?: ReactNode
  /** Where reading the text aloud is counted, when the text is not in a popover. */
  speakSurface?: SurfaceByFeature["text_to_speech"]
}

export function SelectionSourceContent({
  text,
  defaultExpanded = false,
  emptyPlaceholder,
  separatorClassName,
  actions,
  editor,
  speakSurface,
}: SelectionSourceContentProps) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const displayText = text || emptyPlaceholder || ""

  return (
    <>
      {editor ?? (
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <ScrollArea className="min-w-0 flex-1" viewportClassName={cn(expanded && "max-h-18")}>
              <p
                dir="auto"
                className={cn(
                  "text-sm [overflow-wrap:anywhere] break-words whitespace-pre-wrap text-zinc-600 dark:text-zinc-400",
                  !expanded && "line-clamp-3",
                )}
              >
                {displayText}
              </p>
            </ScrollArea>
            <Button
              variant="ghost-secondary"
              size="icon-xs"
              className="size-5.5 shrink-0"
              onClick={() => setExpanded((prev) => !prev)}
            >
              <Activity mode={expanded ? "visible" : "hidden"}>
                <IconChevronUp />
              </Activity>
              <Activity mode={expanded ? "hidden" : "visible"}>
                <IconChevronDown />
              </Activity>
            </Button>
          </div>
          {/* Always shown: the chevron only expands the text. */}
          <Activity mode={text ? "visible" : "hidden"}>
            <div className="flex items-center gap-1">
              <CopyButton text={text ?? undefined} />
              <SpeakButton text={text ?? undefined} surface={speakSurface} />
              {actions}
            </div>
          </Activity>
        </div>
      )}
      <Separator className={cn("opacity-60", text ? "mt-1.5" : "mt-3", separatorClassName)} />
    </>
  )
}
