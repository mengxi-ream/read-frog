import type { ReactNode } from "react"
import {
  IconAppWindow,
  IconChevronLeft,
  IconEyeOff,
  IconRefresh,
  IconWorld,
} from "@tabler/icons-react"
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/base-ui/dropdown-menu"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { sitePatternForHost } from "@/utils/url-pattern"

// Stands in for the place it is turned back on, so the sentence around it can be
// split off and the place rendered as one unbreakable piece.
const SETTINGS_SLOT = "\uE000"

interface HideChoicesProps {
  /** Names what gets hidden, so the choices below only have to name a scope. */
  title: string
  /**
   * Where its switch and its list of sites undo every choice here: the control's options page,
   * e.g. "Options → Floating Button", or on a phone `getThisPhoneLocation()`.
   */
  settingsLocation: string
  /** Left out where there is no page to reload, as in the side panel. */
  onHideUntilReload?: () => void
  /** Left out where there is no site, as in the side panel. */
  onHideOnSite?: (hostname: string) => void
  onHideOnAllSites: () => void
}

interface HideMenuItemsProps extends HideChoicesProps {
  onItemMouseDown?: (event: React.MouseEvent) => void
}

/**
 * The menu behind the × on the floating button and on the selection toolbar.
 *
 * Choices go from the smallest scope to the largest, and every one only hides
 * the control: its feature stays on, keys and all, since only simple mode
 * turns a feature off. The first changes no setting, so the × can simply close
 * the control. The other two save a setting, and the note under them says
 * where to undo that: once they apply, the control that opened this menu is
 * gone. Where there is no page to reload or site to name, as in the side
 * panel, only all sites is offered.
 */
export function HideMenuItems({
  title,
  settingsLocation,
  onHideUntilReload,
  onHideOnSite,
  onHideOnAllSites,
  onItemMouseDown,
}: HideMenuItemsProps) {
  // Empty for local files: there is no site to name, so that choice is left out.
  const hostname = window.location.hostname

  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel className="flex items-center gap-1.5">
          <IconEyeOff className="size-3.5 shrink-0" />
          {title}
        </DropdownMenuLabel>
        {onHideUntilReload && (
          <DropdownMenuItem onMouseDown={onItemMouseDown} onClick={onHideUntilReload}>
            <IconRefresh className="text-muted-foreground" />
            {i18n.t("hideMenu.untilReload")}
          </DropdownMenuItem>
        )}
        {onHideOnSite && hostname && (
          <DropdownMenuItem
            title={hostname}
            onMouseDown={onItemMouseDown}
            onClick={() => onHideOnSite(hostname)}
          >
            <IconAppWindow className="text-muted-foreground" />
            <span className="min-w-0 truncate">{i18n.t("hideMenu.onSite", [hostname])}</span>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onMouseDown={onItemMouseDown} onClick={onHideOnAllSites}>
          <IconWorld className="text-muted-foreground" />
          {i18n.t("hideMenu.onAllSites")}
        </DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <RestoreHint settingsLocation={settingsLocation} className="px-1.5" />
    </>
  )
}

/**
 * The same choices on a phone, where the × would need a pointer over it to show: the second level
 * of the panel that has a row for them.
 */
export function HideView({
  title,
  settingsLocation,
  onHideUntilReload,
  onHideOnSite,
  onHideOnAllSites,
  onBack,
}: HideChoicesProps & { onBack: () => void }) {
  const hostname = window.location.hostname

  return (
    <>
      <button
        type="button"
        aria-label={`${i18n.t("hideMenu.back")}: ${title}`}
        className="flex h-8 w-full shrink-0 cursor-pointer items-center gap-1 rounded-md px-1 text-left text-[13px] font-medium hover:bg-secondary"
        onClick={onBack}
      >
        <IconChevronLeft className="size-4 shrink-0" />
        <span className="truncate">{title}</span>
      </button>
      <div className="-mx-1 my-1 h-px shrink-0 bg-border" />
      {onHideUntilReload && (
        <HideViewRow icon={<IconRefresh />} onClick={onHideUntilReload}>
          {i18n.t("hideMenu.untilReload")}
        </HideViewRow>
      )}
      {onHideOnSite && hostname && (
        <HideViewRow icon={<IconAppWindow />} onClick={() => onHideOnSite(hostname)}>
          {i18n.t("hideMenu.onSite", [hostname])}
        </HideViewRow>
      )}
      <HideViewRow icon={<IconWorld />} onClick={onHideOnAllSites}>
        {i18n.t("hideMenu.onAllSites")}
      </HideViewRow>
      <div className="-mx-1 my-1 h-px shrink-0 bg-border" />
      <RestoreHint settingsLocation={settingsLocation} className="px-2" />
    </>
  )
}

function HideViewRow({
  icon,
  onClick,
  children,
}: {
  icon: ReactNode
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      className="flex h-8 w-full shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-secondary [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground"
      onClick={onClick}
    >
      {icon}
      <span className="min-w-0 truncate">{children}</span>
    </button>
  )
}

function RestoreHint({
  settingsLocation,
  className,
}: {
  settingsLocation: string
  className: string
}) {
  const [beforeSettings, afterSettings] = i18n
    .t("hideMenu.restoreHint", [SETTINGS_SLOT])
    .split(SETTINGS_SLOT)

  return (
    // Zero width with a full minimum: the note wraps to the width the choices
    // set, instead of stretching the menu to its own length. Lines may break
    // around the location but never inside it ("悬浮/按钮"), and balance keeps
    // a CJK break from stranding one character.
    <p
      className={cn(
        "w-0 min-w-full shrink-0 py-1 text-xs text-balance whitespace-normal text-muted-foreground",
        className,
      )}
    >
      {beforeSettings}
      <span className="whitespace-nowrap">{settingsLocation}</span>
      {afterSettings}
    </p>
  )
}

/** Where a phone brings back what is hidden on it: the page's first section. */
export function getThisPhoneLocation(): string {
  return `${i18n.t("popup.options")} → ${i18n.t("options.preference.title")}`
}

/**
 * Adds a site to an opt-out list in the form the popup's per-site switches
 * store: the user pointed at a page, so "this site" covers what lives under it.
 */
export function addSitePattern(patterns: readonly string[], hostname: string): string[] {
  const pattern = sitePatternForHost(hostname)
  return patterns.includes(pattern) ? [...patterns] : [...patterns, pattern]
}
