import type { ReactNode } from "react"
import type { AnimatedIconDef } from "@/components/icons/animated/engine"
import { Link } from "react-router"
import { AnimatedIcon } from "@/components/icons/animated/animated-icon"
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/base-ui/sidebar"

/** Whether `pathname` is the page at `path` or one of the detail pages drilled into from it. */
export function isAt(pathname: string, path: string) {
  return pathname === path || pathname.startsWith(`${path}/`)
}

/** A sidebar row that opens one options page. */
export function NavLinkItem({
  to,
  icon,
  label,
  isActive,
  badge,
}: {
  to: string
  icon: AnimatedIconDef
  label: string
  isActive: boolean
  badge?: ReactNode
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton render={<Link to={to} />} isActive={isActive} tooltip={label}>
        <AnimatedIcon icon={icon} />
        <span>{label}</span>
        {badge}
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}
