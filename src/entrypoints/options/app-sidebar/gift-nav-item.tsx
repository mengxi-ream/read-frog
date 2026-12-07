import { Link, useLocation } from "react-router"
import { AnimatedIcon } from "@/components/icons/animated/animated-icon"
import { gift } from "@/components/icons/animated/defs"
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/base-ui/sidebar"
import { i18n } from "@/utils/i18n"
import { useGiftStatus } from "../pages/gift/use-gift-status"

/**
 * The gift page's entry, there only for a member who can gift friends a month of Pro. Its dot
 * stays until the page is opened, and comes back each year the slots open again; the server
 * decides both.
 */
export function GiftNavItem() {
  const { status } = useGiftStatus()
  const { pathname } = useLocation()

  if (status?.eligible !== true) {
    return null
  }

  const label = i18n.t("options.gift.title")

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        render={<Link to="/gift" />}
        isActive={pathname === "/gift"}
        tooltip={label}
        className="relative"
        data-testid="gift-nav-item"
      >
        <AnimatedIcon icon={gift} />
        <span className="truncate">{label}</span>
        {status.showDot && (
          <>
            <span
              aria-hidden="true"
              data-testid="gift-nav-dot"
              className="ml-auto size-2 shrink-0 rounded-full bg-accent group-data-[collapsible=icon]:hidden"
            />
            {/* The collapsed sidebar shows only the icon: the dot moves onto it. */}
            <span
              aria-hidden="true"
              className="absolute top-[5px] left-[19px] hidden size-[7px] rounded-full bg-accent ring-2 ring-sidebar group-data-[collapsible=icon]:block"
            />
          </>
        )}
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}
