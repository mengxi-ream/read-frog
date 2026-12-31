import type { RoutePath } from "./nav-items"
import { useAtomValue } from "jotai"
import { useLocation } from "react-router"
import { adjustmentsHorizontal, api, flask, gauge } from "@/components/icons/animated/defs"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
} from "@/components/ui/base-ui/sidebar"
import { configAtom } from "@/utils/atoms/config"
import { isShown } from "@/utils/features"
import { i18n } from "@/utils/i18n"
import { NavGroup, NavSubLinkItem } from "./nav-group"
import { getPageTitleKey, getRouteFeature } from "./nav-items"
import { isAt, NavLinkItem } from "./nav-link-item"

export function SettingsNav() {
  const { pathname } = useLocation()
  const config = useAtomValue(configAtom)
  const shows = (path: RoutePath) => isShown(config, getRouteFeature(path))

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{i18n.t("options.sidebar.settings")}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          <NavLinkItem
            to="/usage"
            icon={gauge}
            label={i18n.t(getPageTitleKey("/usage"))}
            isActive={isAt(pathname, "/usage")}
          />
          <NavLinkItem
            to="/api-providers"
            icon={api}
            label={i18n.t(getPageTitleKey("/api-providers"))}
            isActive={isAt(pathname, "/api-providers")}
          />
          <NavLinkItem
            to="/preference"
            icon={adjustmentsHorizontal}
            label={i18n.t(getPageTitleKey("/preference"))}
            // The landing page: the options page opens on Preference.
            isActive={isAt(pathname, "/preference") || pathname === "/"}
          />
          <NavGroup
            label={i18n.t("options.advanced.title")}
            icon={flask}
            active={isAt(pathname, "/advanced")}
          >
            {shows("/advanced/glossary") && (
              <NavSubLinkItem
                to="/advanced/glossary"
                label={i18n.t(getPageTitleKey("/advanced/glossary"))}
                isActive={isAt(pathname, "/advanced/glossary")}
              />
            )}
            <NavSubLinkItem
              to="/advanced/site-rules"
              label={i18n.t(getPageTitleKey("/advanced/site-rules"))}
              isActive={isAt(pathname, "/advanced/site-rules")}
            />
            <NavSubLinkItem
              to="/advanced/simple-mode"
              label={i18n.t(getPageTitleKey("/advanced/simple-mode"))}
              isActive={isAt(pathname, "/advanced/simple-mode")}
            />
            <NavSubLinkItem
              to="/advanced/other-settings"
              label={i18n.t(getPageTitleKey("/advanced/other-settings"))}
              isActive={isAt(pathname, "/advanced/other-settings")}
            />
          </NavGroup>
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
