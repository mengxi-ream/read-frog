import { useLocation } from "react-router"
import { notebook, plugConnected } from "@/components/icons/animated/defs"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
} from "@/components/ui/base-ui/sidebar"
import { i18n } from "@/utils/i18n"
import { isAt, NavLinkItem } from "./nav-link-item"

/**
 * What happens to the words saved while reading: the notebases they go into and are reviewed
 * from, and the AI assistants that can read and add to them over MCP.
 */
export function LearnNav() {
  const { pathname } = useLocation()

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{i18n.t("options.sidebar.learn")}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          <NavLinkItem
            to="/notebase"
            icon={notebook}
            label={i18n.t("options.notebase.title")}
            isActive={isAt(pathname, "/notebase")}
          />
          <NavLinkItem
            to="/mcp"
            icon={plugConnected}
            label={i18n.t("options.mcp.title")}
            isActive={isAt(pathname, "/mcp")}
          />
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
