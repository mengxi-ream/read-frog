import { Icon } from "@iconify/react"
import { Link, useLocation } from "react-router"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/base-ui/sidebar"
import { i18n } from "@/utils/i18n"
import { GiftNavItem } from "./gift-nav-item"
import { SurveyNavItem } from "./survey-nav-item"

export function ProductNav() {
  const { pathname } = useLocation()

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{i18n.t("options.sidebar.product")}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {/* Feedback and the roadmap used to leave for the portal; they are cards on this
              page now, among the other ways to reach us. */}
          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link to="/help-and-community" />}
              isActive={pathname === "/help-and-community"}
              tooltip={i18n.t("options.helpAndCommunity.title")}
            >
              <Icon icon="tabler:message-circle" />
              <span>{i18n.t("options.helpAndCommunity.title")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>

          <GiftNavItem />

          <SurveyNavItem />
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
