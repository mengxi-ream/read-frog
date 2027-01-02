import { IconChevronLeft } from "@tabler/icons-react"
import { Activity } from "react"
import { Button } from "@/components/ui/base-ui/button"
import { cn } from "@/utils/styles/utils"

type TransitionDirection = "back" | "forward"

export interface PanelContentProps {
  children: React.ReactNode
  header?: { title: string; onBack: () => void }
  transition?: { key: string; direction: TransitionDirection }
}

function TransitionContent({
  children,
  direction,
  transitionKey,
}: {
  children: React.ReactNode
  direction: TransitionDirection
  transitionKey: string
}) {
  return (
    <div
      key={transitionKey}
      data-direction={direction}
      className={cn(
        "animate-in duration-200 ease-out fade-in-0",
        direction === "forward" ? "slide-in-from-right-3" : "slide-in-from-left-3",
      )}
    >
      {children}
    </div>
  )
}

/** What the menu shows, in whichever box it opens in: a flex column that caps its height. */
export function PanelContent({ children, header, transition }: PanelContentProps) {
  return (
    <>
      <Activity mode={header ? "visible" : "hidden"}>
        <div className="flex items-center gap-2 border-b border-border px-2 py-1.5">
          <Button
            type="button"
            variant="ghost-secondary"
            size="icon-sm"
            aria-label="Back to subtitles menu"
            onClick={header?.onBack}
            className="rounded-full"
          >
            <IconChevronLeft className="size-4" />
          </Button>

          <div className="min-w-0 truncate text-xs font-medium">{header?.title}</div>
        </div>
      </Activity>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {transition ? (
          <TransitionContent direction={transition.direction} transitionKey={transition.key}>
            {children}
          </TransitionContent>
        ) : (
          children
        )}
      </div>
    </>
  )
}
