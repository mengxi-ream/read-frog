import { AnimatedIcon } from "@/components/icons/animated/animated-icon"
import { chevronLeft } from "@/components/icons/animated/defs"
import { Button } from "@/components/ui/base-ui/button"
import { useSidebar } from "@/components/ui/base-ui/sidebar"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"

/**
 * Straddles the sidebar's right border, vertically centered.
 * The wrapper owns the centering transform so the button keeps its own press transform.
 */
export function CollapseToggle() {
  const { open, toggleSidebar } = useSidebar()

  return (
    <div className="absolute top-1/2 right-0 hidden translate-x-1/2 -translate-y-1/2 md:block">
      <Button
        variant="outline"
        size="icon-xs"
        aria-label={i18n.t("options.sidebar.toggle")}
        onClick={toggleSidebar}
        className="rounded-full bg-sidebar text-muted-foreground hover:bg-sidebar-accent hover:text-foreground dark:bg-sidebar dark:hover:bg-sidebar-accent"
      >
        {/* One chevron turned round, rather than two swapped, so the turn can be seen. */}
        <AnimatedIcon
          icon={chevronLeft}
          className={cn(
            "transition-transform duration-600 ease-spring motion-reduce:transition-none",
            !open && "rotate-180",
          )}
        />
      </Button>
    </div>
  )
}
