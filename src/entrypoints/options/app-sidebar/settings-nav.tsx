import { Link, useLocation } from "react-router"
import { AnimatedIcon } from "@/components/icons/animated/animated-icon"
import { adjustmentsHorizontal, api, command, gauge } from "@/components/icons/animated/defs"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/base-ui/sidebar"
import { i18n } from "@/utils/i18n"

export function SettingsNav() {
  const { pathname } = useLocation()

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{i18n.t("options.sidebar.settings")}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link to="/usage" />}
              isActive={pathname === "/usage"}
              tooltip={i18n.t("options.usage.title")}
            >
              <AnimatedIcon icon={gauge} />
              <span>{i18n.t("options.usage.title")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>

          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link to="/api-providers" />}
              isActive={pathname === "/api-providers"}
              tooltip={i18n.t("options.apiProviders.title")}
            >
              <AnimatedIcon icon={api} />
              <span>{i18n.t("options.apiProviders.title")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>

          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link to="/preference" />}
              // The landing page: the options page opens on Preference.
              isActive={pathname.startsWith("/preference") || pathname === "/"}
              tooltip={i18n.t("options.preference.title")}
            >
              <AnimatedIcon icon={adjustmentsHorizontal} />
              <span>{i18n.t("options.preference.title")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>

          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link to="/shortcuts" />}
              isActive={pathname === "/shortcuts"}
              tooltip={i18n.t("options.shortcuts.title")}
            >
              <AnimatedIcon icon={command} />
              <span>{i18n.t("options.shortcuts.title")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
