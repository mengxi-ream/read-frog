import type { RoutePath } from "./nav-items"
import { useAtomValue } from "jotai"
import { useLocation } from "react-router"
import { NewBadge } from "@/components/badges/new-badge"
import { badgeCc, book, fileTypePdf, keyboard, world } from "@/components/icons/animated/defs"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
} from "@/components/ui/base-ui/sidebar"
import { configAtom } from "@/utils/atoms/config"
import { isShown } from "@/utils/features"
import { i18n } from "@/utils/i18n"
import { getRouteFeature } from "./nav-items"
import { isAt, NavLinkItem } from "./nav-link-item"

/**
 * One row per kind of thing being read, so a setting is found by what you are reading: a PDF's
 * translation is under PDFs, not with web pages. What works on all of them is in `ToolsNav`.
 * First in the sidebar, so the PDF and ebook readers are in view as the page opens.
 */
export function ReadAndTranslateNav() {
  const { pathname } = useLocation()
  const config = useAtomValue(configAtom)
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
            label={i18n.t("options.translation.title")}
            isActive={isAt(pathname, "/page-translation")}
          />
          {shows("/video-subtitles") && (
            <NavLinkItem
              to="/video-subtitles"
              icon={badgeCc}
              label={i18n.t("options.videoSubtitles.title")}
              isActive={isAt(pathname, "/video-subtitles")}
            />
          )}
          <NavLinkItem
            to="/pdf"
            icon={fileTypePdf}
            label={i18n.t("options.pdf.title")}
            isActive={isAt(pathname, "/pdf")}
            badge={<NewBadge size="sm" className="ml-auto" />}
          />
          <NavLinkItem
            to="/ebooks"
            icon={book}
            label={i18n.t("options.ebooks.title")}
            isActive={isAt(pathname, "/ebooks")}
            badge={<NewBadge size="sm" className="ml-auto" />}
          />
          {shows("/input-translation") && (
            <NavLinkItem
              to="/input-translation"
              icon={keyboard}
              label={i18n.t("options.inputTranslation.title")}
              isActive={isAt(pathname, "/input-translation")}
            />
          )}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
