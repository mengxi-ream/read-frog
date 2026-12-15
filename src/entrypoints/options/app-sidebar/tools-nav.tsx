import type { RoutePath } from "./nav-items"
import { useAtomValue } from "jotai"
import { useLocation } from "react-router"
import { browser } from "#imports"
import { AnimatedIcon } from "@/components/icons/animated/animated-icon"
import {
  highlight,
  languageHiragana,
  layersIntersect,
  messageCircle,
  sparkles,
  speakerphone,
} from "@/components/icons/animated/defs"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/base-ui/sidebar"
import { configAtom } from "@/utils/atoms/config"
import { TRANSLATION_HUB_PAGE_PATH } from "@/utils/constants/translation-hub"
import { isFeatureOn, isShown } from "@/utils/features"
import { i18n } from "@/utils/i18n"
import { isSidePanelEnabled } from "@/utils/side-panel"
import { DIFFICULT_WORDS_ROUTE, useIsDifficultWordsOpen } from "../pages/difficult-words/access"
import { NavGroup, NavSubLinkItem } from "./nav-group"
import { getRouteFeature } from "./nav-items"
import { isAt, NavLinkItem } from "./nav-link-item"

const OVERLAY_TOOLS_PATHS = ["/floating-button", "/selection-toolbar", "/context-menu"] as const

/** What works on whatever is being read, rather than on one kind of it. */
export function ToolsNav() {
  const { pathname } = useLocation()
  const config = useAtomValue(configAtom)
  // A page of a feature simple mode turned off leaves the sidebar with it, and a group left
  // with nothing to list goes too.
  const shows = (path: RoutePath) => isShown(config, getRouteFeature(path))
  const shownOverlayToolsPaths = OVERLAY_TOOLS_PATHS.filter(shows)
  // Only for the accounts it is open to while it is in testing.
  const isDifficultWordsOpen = useIsDifficultWordsOpen()

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{i18n.t("options.sidebar.tools")}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          <NavLinkItem
            to="/custom-actions"
            icon={sparkles}
            label={i18n.t("options.selectionToolbar.customActions.title")}
            isActive={isAt(pathname, "/custom-actions")}
          />
          {isDifficultWordsOpen && (
            <NavLinkItem
              to={DIFFICULT_WORDS_ROUTE}
              icon={highlight}
              label={i18n.t("options.difficultWords.title")}
              isActive={isAt(pathname, DIFFICULT_WORDS_ROUTE)}
            />
          )}
          <NavLinkItem
            to="/tts"
            icon={speakerphone}
            label={i18n.t("options.tts.title")}
            isActive={isAt(pathname, "/tts")}
          />
          {/* Chat lives in the side panel, so its page shows only while the panel does. */}
          {isSidePanelEnabled(config) && (
            <NavLinkItem
              to="/chat"
              icon={messageCircle}
              label={i18n.t("options.chat.title")}
              isActive={isAt(pathname, "/chat")}
            />
          )}
          {shownOverlayToolsPaths.length > 0 && (
            <NavGroup
              label={i18n.t("options.overlayTools.title")}
              icon={layersIntersect}
              active={OVERLAY_TOOLS_PATHS.some((path) => isAt(pathname, path))}
            >
              {shows("/floating-button") && (
                <NavSubLinkItem
                  to="/floating-button"
                  label={i18n.t("options.floatingButton.title")}
                  isActive={isAt(pathname, "/floating-button")}
                />
              )}
              {shows("/selection-toolbar") && (
                <NavSubLinkItem
                  to="/selection-toolbar"
                  label={i18n.t("options.selectionToolbar.title")}
                  isActive={isAt(pathname, "/selection-toolbar")}
                />
              )}
              {shows("/context-menu") && (
                <NavSubLinkItem
                  to="/context-menu"
                  label={i18n.t("options.contextMenu.title")}
                  isActive={isAt(pathname, "/context-menu")}
                />
              )}
            </NavGroup>
          )}
          {isFeatureOn(config, "translationHub") && (
            <SidebarMenuItem>
              <SidebarMenuButton
                render={
                  <a
                    href={browser.runtime.getURL(TRANSLATION_HUB_PAGE_PATH)}
                    target="_blank"
                    rel="noopener noreferrer"
                  />
                }
                tooltip={i18n.t("options.tools.translationHub")}
              >
                <AnimatedIcon icon={languageHiragana} />
                <span>{i18n.t("options.tools.translationHub")}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
