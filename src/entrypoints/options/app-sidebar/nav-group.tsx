import type { ReactNode } from "react"
import type { AnimatedIconDef } from "@/components/icons/animated/engine"
import { IconChevronRight } from "@tabler/icons-react"
import { useState } from "react"
import { Link } from "react-router"
import { AnimatedIcon } from "@/components/icons/animated/animated-icon"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/base-ui/collapsible"
import {
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@/components/ui/base-ui/sidebar"

/** A row that opens and closes the pages under it, instead of opening a page of its own. */
export function NavGroup({
  label,
  icon,
  active,
  children,
}: {
  label: string
  icon: AnimatedIconDef
  /** One of its pages is open. */
  active: boolean
  children: ReactNode
}) {
  return (
    <CollapsibleNavGroup active={active}>
      <SidebarMenuItem>
        <CollapsibleTrigger render={<SidebarMenuButton isActive={active} tooltip={label} />}>
          <AnimatedIcon icon={icon} />
          <span>{label}</span>
          <IconChevronRight className="ml-auto transition-transform duration-600 ease-spring group-data-open/collapsible:rotate-90 motion-reduce:transition-none" />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>{children}</SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </CollapsibleNavGroup>
  )
}

/** One page under a `NavGroup`. */
export function NavSubLinkItem({
  to,
  label,
  isActive,
}: {
  to: string
  label: string
  isActive: boolean
}) {
  return (
    <SidebarMenuSubItem>
      <SidebarMenuSubButton render={<Link to={to} />} isActive={isActive}>
        <span>{label}</span>
      </SidebarMenuSubButton>
    </SidebarMenuSubItem>
  )
}

/**
 * A feature group that opens whenever the route lands on one of its pages — from a link, the
 * command palette or a URL as much as from the sidebar — and otherwise opens and closes only by
 * hand. Base UI reads `defaultOpen` once, so a route-driven `defaultOpen` neither opened the
 * group nor stayed quiet about changing.
 */
function CollapsibleNavGroup({ active, children }: { active: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(active)
  // Adjusted while rendering rather than in an effect, so the group opens with the page instead of
  // a frame later. Comparing booleans, one update settles it.
  const [wasActive, setWasActive] = useState(active)
  if (active !== wasActive) {
    setWasActive(active)
    if (active) setOpen(true)
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen} className="group/collapsible">
      {children}
    </Collapsible>
  )
}
