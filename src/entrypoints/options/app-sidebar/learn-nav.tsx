import { useAtomValue } from "jotai"
import { useLocation } from "react-router"
import { highlight, notebook, plugConnected } from "@/components/icons/animated/defs"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
} from "@/components/ui/base-ui/sidebar"
import { configAtom } from "@/utils/atoms/config"
import { isShown } from "@/utils/features"
import { i18n } from "@/utils/i18n"
import { DIFFICULT_WORDS_ROUTE, useIsDifficultWordsOpen } from "../pages/difficult-words/access"
import { getPageTitleKey, getRouteFeature } from "./nav-items"
import { isAt, NavLinkItem } from "./nav-link-item"

/**
 * Learning words while reading: marking the ones you may not know, the notebases the saved
 * ones go into and are reviewed from, and the AI assistants that can read and add to them
 * over MCP.
 */
export function LearnNav() {
  const { pathname } = useLocation()
  const config = useAtomValue(configAtom)
  // Simple mode can take it away, and while it is in testing an account it is closed to
  // doesn't see it.
  const showsDifficultWords =
    useIsDifficultWordsOpen() && isShown(config, getRouteFeature(DIFFICULT_WORDS_ROUTE))

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{i18n.t("options.sidebar.learn")}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {showsDifficultWords && (
            <NavLinkItem
              to={DIFFICULT_WORDS_ROUTE}
              icon={highlight}
              label={i18n.t(getPageTitleKey("/difficult-words"))}
              isActive={isAt(pathname, DIFFICULT_WORDS_ROUTE)}
            />
          )}
          <NavLinkItem
            to="/notebase"
            icon={notebook}
            label={i18n.t(getPageTitleKey("/notebase"))}
            isActive={isAt(pathname, "/notebase")}
          />
          <NavLinkItem
            to="/mcp"
            icon={plugConnected}
            label={i18n.t(getPageTitleKey("/mcp"))}
            isActive={isAt(pathname, "/mcp")}
          />
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
