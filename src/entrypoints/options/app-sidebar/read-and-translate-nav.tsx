import type { RoutePath } from "./nav-items"
import { useAtomValue } from "jotai"
import { useLocation } from "react-router"
import { badgeCc, fileText, keyboard, manga, world } from "@/components/icons/animated/defs"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
} from "@/components/ui/base-ui/sidebar"
import { useMangaAccess } from "@/hooks/use-manga-access"
import { configAtom } from "@/utils/atoms/config"
import { isShown } from "@/utils/features"
import { i18n } from "@/utils/i18n"
import { getPageTitleKey, getRouteFeature } from "./nav-items"
import { isAt, NavLinkItem } from "./nav-link-item"

/**
 * One row per kind of thing being read, so a setting is found by what you are reading: a PDF's
 * translation is under File Translation, not with web pages. What works on all of them is in
 * `ToolsNav`. First in the sidebar, so the PDF and ebook readers are in view as the page opens.
 */
export function ReadAndTranslateNav() {
  const { pathname } = useLocation()
  const config = useAtomValue(configAtom)
  const { allowed: mangaAllowed } = useMangaAccess()
  // A page of a feature simple mode turned off leaves the sidebar with it.
  const shows = (path: RoutePath) => isShown(config, getRouteFeature(path))

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{i18n.t("options.sidebar.readAndTranslate")}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          <NavLinkItem
            to="/page-translation"
            icon={world}
            label={i18n.t(getPageTitleKey("/page-translation"))}
            isActive={isAt(pathname, "/page-translation")}
          />
          {shows("/video-subtitles") && (
            <NavLinkItem
              to="/video-subtitles"
              icon={badgeCc}
              label={i18n.t(getPageTitleKey("/video-subtitles"))}
              isActive={isAt(pathname, "/video-subtitles")}
            />
          )}
          {mangaAllowed && shows("/manga") && (
            <NavLinkItem
              to="/manga"
              icon={manga}
              label={i18n.t(getPageTitleKey("/manga"))}
              isActive={isAt(pathname, "/manga")}
            />
          )}
          {shows("/file-translation") && (
            <NavLinkItem
              to="/file-translation"
              icon={fileText}
              label={i18n.t(getPageTitleKey("/file-translation"))}
              isActive={isAt(pathname, "/file-translation")}
            />
          )}
          {shows("/input-translation") && (
            <NavLinkItem
              to="/input-translation"
              icon={keyboard}
              label={i18n.t(getPageTitleKey("/input-translation"))}
              isActive={isAt(pathname, "/input-translation")}
            />
          )}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
