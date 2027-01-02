import type { PanelSide } from "../host/types"
import type { SidePanelTool, SidePanelToolId } from "../tools"
import { IconSettings, IconX } from "@tabler/icons-react"
import { Icon } from "@/components/icon"
import { Button } from "@/components/ui/base-ui/button"
import { UserAccountMenuSidePanel } from "@/components/user-account-menu"
import { getUiLocale, i18n } from "@/utils/i18n"
import { openOptionsPage } from "@/utils/navigation"
import { cn } from "@/utils/styles/utils"

/**
 * The panel's edge: the tools at the top, then settings and the account. The browser draws a
 * close button on its own panel; the panel in a page has one here, above the tools. Where the
 * browser says which side its panel is on (Chrome 140 and later), the rail keeps to the window's
 * outer edge, left with a panel on the left. Elsewhere it stays on the right.
 *
 * As a bar, for a phone, which has no width to spare, it runs along the panel's top, with the
 * close button at its end.
 *
 * It uses the options sidebar's colours, but only the icon's well is filled, never the label
 * under it: the well keeps one shape however long a label runs in another language. Every
 * well and button here is 32 px with the same radius, so the whole rail lines up.
 */
export function SidePanelRail({
  tools,
  activeToolId,
  onToolChange,
  side,
  bar = false,
  badges,
  onClose,
}: {
  tools: readonly SidePanelTool[]
  activeToolId: SidePanelToolId
  onToolChange: (id: SidePanelToolId) => void
  side: PanelSide
  bar?: boolean
  /** A number on a tool's icon (Review's cards due), with what it says for a screen reader. */
  badges?: Partial<Record<SidePanelToolId, { count: number; label: string }>>
  /** For the panel in a page, which has no close button of the browser's. */
  onClose?: () => void
}) {
  const locale = getUiLocale()

  return (
    <nav
      aria-label={i18n.t("sidePanel.tools.label")}
      className={cn(
        "flex shrink-0 items-center border-sidebar-border bg-sidebar text-sidebar-foreground",
        bar
          ? "w-full gap-3 border-b px-2 py-1 touch-line:hidden"
          : ["w-[60px] flex-col", side === "right" ? "border-l" : "border-r"],
      )}
    >
      {onClose && (
        <Button
          variant="ghost-secondary"
          size="icon"
          className={bar ? "order-last" : "mt-3"}
          onClick={onClose}
          title={i18n.t("sidePanel.close")}
          aria-label={i18n.t("sidePanel.close")}
        >
          <IconX className="size-[18px]" />
        </Button>
      )}
      <div className={bar ? "flex min-w-0 flex-1 gap-1" : "flex w-full flex-col gap-2 pt-3"}>
        {tools.map((tool) => {
          const active = tool.id === activeToolId
          const badge = badges?.[tool.id]
          return (
            <button
              key={tool.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => onToolChange(tool.id)}
              className={cn(
                "group/rail-item flex w-full cursor-pointer flex-col items-center gap-1 py-0.5 text-[11px] leading-tight outline-none",
                bar && "max-w-20 min-w-0",
                active
                  ? "font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span
                className={cn(
                  "relative flex size-8 items-center justify-center rounded-lg transition-colors group-focus-visible/rail-item:ring-3 group-focus-visible/rail-item:ring-ring/50",
                  active
                    ? "bg-sidebar-selected"
                    : "group-hover/rail-item:bg-secondary dark:group-hover/rail-item:bg-secondary/50",
                )}
              >
                <Icon icon={tool.icon} className="size-[18px]" />
                {badge && badge.count > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-1 -right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] leading-none font-semibold text-accent-foreground tabular-nums ring-2 ring-sidebar"
                  >
                    {badge.count > 99 ? "99+" : badge.count}
                  </span>
                )}
              </span>
              {/* A label too long for the rail wraps under the well, hyphenated in its own
                  language rather than broken mid-word. */}
              <span
                lang={locale}
                className="w-full text-center [overflow-wrap:break-word] hyphens-auto"
              >
                {i18n.t(tool.label)}
              </span>
              {badge && badge.count > 0 && <span className="sr-only">{badge.label}</span>}
            </button>
          )
        })}
      </div>

      <div
        className={
          bar ? "flex items-center gap-3" : "mt-auto flex flex-col items-center gap-2 pb-3"
        }
      >
        <Button
          variant="ghost-secondary"
          size="icon"
          onClick={() => void openOptionsPage()}
          title={i18n.t("sidePanel.settings")}
          aria-label={i18n.t("sidePanel.settings")}
        >
          <IconSettings className="size-[18px]" />
        </Button>
        <UserAccountMenuSidePanel menuSide={bar ? "bottom" : side === "right" ? "left" : "right"} />
      </div>
    </nav>
  )
}
