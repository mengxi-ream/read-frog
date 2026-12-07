import type { ReactNode } from "react"
import type { RoutePath } from "./nav-items"
import { IconChevronRight } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { useState } from "react"
import { Link, useLocation } from "react-router"
import { browser } from "#imports"
import { NewBadge } from "@/components/badges/new-badge"
import { AnimatedIcon } from "@/components/icons/animated/animated-icon"
import {
  fileTypePdf,
  flask,
  highlight,
  languageHiragana,
  layersIntersect,
  sparkles,
  speakerphone,
  translate,
} from "@/components/icons/animated/defs"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/base-ui/collapsible"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@/components/ui/base-ui/sidebar"
import { configAtom } from "@/utils/atoms/config"
import { TRANSLATION_HUB_PAGE_PATH } from "@/utils/constants/translation-hub"
import { isFeatureOn, isShown } from "@/utils/features"
import { i18n } from "@/utils/i18n"
import { DIFFICULT_WORDS_ROUTE, useIsDifficultWordsOpen } from "../pages/difficult-words/access"
import { getRouteFeature } from "./nav-items"

const OVERLAY_TOOLS_PATHS = ["/floating-button", "/selection-toolbar", "/context-menu"] as const
/**
 * The three in-extension translation pages. Grouped because they are one feature
 * seen in three surfaces — a page, a video, a text box — and listing them flat
 * put three of the eight top-level entries on the same subject.
 *
 * `startsWith`, because two of them own detail pages (`/page-translation/prompts`
 * and the rest), and the group has to stay lit while one is open.
 */
const TRANSLATION_PATHS = ["/page-translation", "/video-subtitles", "/input-translation"] as const

export function FeaturesNav() {
  const { pathname } = useLocation()
  const config = useAtomValue(configAtom)
  // A page of a feature simple mode turned off leaves the sidebar with it, and a group left
  // with nothing to list goes too. Pages several features share stay.
  const shows = (path: RoutePath) => isShown(config, getRouteFeature(path))
  const shownOverlayToolsPaths = OVERLAY_TOOLS_PATHS.filter(shows)
  const isOverlayToolsActive = OVERLAY_TOOLS_PATHS.includes(pathname)
  const isTranslationActive = TRANSLATION_PATHS.some((path) => pathname.startsWith(path))
  // `startsWith`, so the group stays lit while a single glossary is open on
  // `/advanced/glossary/:glossaryId`.
  const isAdvancedActive = pathname.startsWith("/advanced")
  // Only for the accounts it is open to while it is in testing.
  const isDifficultWordsOpen = useIsDifficultWordsOpen()

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{i18n.t("options.sidebar.features")}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link to="/custom-actions" />}
              isActive={pathname === "/custom-actions"}
              tooltip={i18n.t("options.selectionToolbar.customActions.title")}
            >
              <AnimatedIcon icon={sparkles} />
              <span>{i18n.t("options.selectionToolbar.customActions.title")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>

          <CollapsibleNavGroup active={isTranslationActive}>
            <SidebarMenuItem>
              <CollapsibleTrigger
                render={
                  <SidebarMenuButton
                    isActive={isTranslationActive}
                    tooltip={i18n.t("options.sidebar.translation")}
                  />
                }
              >
                {/* Page translation's own icon stands for the group: it is the
                    feature the other two are variations of. */}
                <AnimatedIcon icon={translate} />
                <span>{i18n.t("options.sidebar.translation")}</span>
                <IconChevronRight className="ml-auto transition-transform duration-600 ease-spring group-data-open/collapsible:rotate-90 motion-reduce:transition-none" />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <SidebarMenuSub>
                  {shows("/page-translation") && (
                    <SidebarMenuSubItem>
                      <SidebarMenuSubButton
                        render={<Link to="/page-translation" />}
                        isActive={pathname.startsWith("/page-translation")}
                      >
                        <span>{i18n.t("options.translation.title")}</span>
                      </SidebarMenuSubButton>
                    </SidebarMenuSubItem>
                  )}
                  {shows("/video-subtitles") && (
                    <SidebarMenuSubItem>
                      <SidebarMenuSubButton
                        render={<Link to="/video-subtitles" />}
                        isActive={pathname.startsWith("/video-subtitles")}
                      >
                        <span>{i18n.t("options.videoSubtitles.title")}</span>
                      </SidebarMenuSubButton>
                    </SidebarMenuSubItem>
                  )}
                  {shows("/input-translation") && (
                    <SidebarMenuSubItem>
                      <SidebarMenuSubButton
                        render={<Link to="/input-translation" />}
                        isActive={pathname === "/input-translation"}
                      >
                        <span>{i18n.t("options.inputTranslation.title")}</span>
                      </SidebarMenuSubButton>
                    </SidebarMenuSubItem>
                  )}
                </SidebarMenuSub>
              </CollapsibleContent>
            </SidebarMenuItem>
          </CollapsibleNavGroup>

          {/* Translating and reading PDFs, both on the website, so it sits apart from the
              translation group. */}
          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link to="/pdf" />}
              isActive={pathname === "/pdf"}
              tooltip={i18n.t("options.pdf.title")}
            >
              <AnimatedIcon icon={fileTypePdf} />
              <span>{i18n.t("options.pdf.title")}</span>
              <NewBadge size="sm" className="ml-auto" />
            </SidebarMenuButton>
          </SidebarMenuItem>

          {isDifficultWordsOpen && (
            <SidebarMenuItem>
              <SidebarMenuButton
                render={<Link to={DIFFICULT_WORDS_ROUTE} />}
                isActive={pathname === DIFFICULT_WORDS_ROUTE}
                tooltip={i18n.t("options.difficultWords.title")}
              >
                <AnimatedIcon icon={highlight} />
                <span>{i18n.t("options.difficultWords.title")}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}

          {shownOverlayToolsPaths.length > 0 && (
            <CollapsibleNavGroup active={isOverlayToolsActive}>
              <SidebarMenuItem>
                <CollapsibleTrigger
                  render={
                    <SidebarMenuButton
                      isActive={isOverlayToolsActive}
                      tooltip={i18n.t("options.overlayTools.title")}
                    />
                  }
                >
                  <AnimatedIcon icon={layersIntersect} />
                  <span>{i18n.t("options.overlayTools.title")}</span>
                  <IconChevronRight className="ml-auto transition-transform duration-600 ease-spring group-data-open/collapsible:rotate-90 motion-reduce:transition-none" />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <SidebarMenuSub>
                    {shows("/floating-button") && (
                      <SidebarMenuSubItem>
                        <SidebarMenuSubButton
                          render={<Link to="/floating-button" />}
                          isActive={pathname === "/floating-button"}
                        >
                          <span>{i18n.t("options.floatingButton.title")}</span>
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    )}
                    {shows("/selection-toolbar") && (
                      <SidebarMenuSubItem>
                        <SidebarMenuSubButton
                          render={<Link to="/selection-toolbar" />}
                          isActive={pathname === "/selection-toolbar"}
                        >
                          <span>{i18n.t("options.selectionToolbar.title")}</span>
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    )}
                    {shows("/context-menu") && (
                      <SidebarMenuSubItem>
                        <SidebarMenuSubButton
                          render={<Link to="/context-menu" />}
                          isActive={pathname === "/context-menu"}
                        >
                          <span>{i18n.t("options.contextMenu.title")}</span>
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    )}
                  </SidebarMenuSub>
                </CollapsibleContent>
              </SidebarMenuItem>
            </CollapsibleNavGroup>
          )}

          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link to="/tts" />}
              isActive={pathname === "/tts"}
              tooltip={i18n.t("options.tts.title")}
            >
              <AnimatedIcon icon={speakerphone} />
              <span>{i18n.t("options.tts.title")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>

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
          <CollapsibleNavGroup active={isAdvancedActive}>
            <SidebarMenuItem>
              <CollapsibleTrigger
                render={
                  <SidebarMenuButton
                    isActive={isAdvancedActive}
                    tooltip={i18n.t("options.advanced.title")}
                  />
                }
              >
                <AnimatedIcon icon={flask} />
                <span>{i18n.t("options.advanced.title")}</span>
                <IconChevronRight className="ml-auto transition-transform duration-600 ease-spring group-data-open/collapsible:rotate-90 motion-reduce:transition-none" />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <SidebarMenuSub>
                  {shows("/advanced/glossary") && (
                    <SidebarMenuSubItem>
                      <SidebarMenuSubButton
                        render={<Link to="/advanced/glossary" />}
                        isActive={pathname.startsWith("/advanced/glossary")}
                      >
                        <span>{i18n.t("options.advanced.glossary.title")}</span>
                      </SidebarMenuSubButton>
                    </SidebarMenuSubItem>
                  )}
                  <SidebarMenuSubItem>
                    <SidebarMenuSubButton
                      render={<Link to="/advanced/simple-mode" />}
                      isActive={pathname === "/advanced/simple-mode"}
                    >
                      <span>{i18n.t("options.simpleMode.title")}</span>
                    </SidebarMenuSubButton>
                  </SidebarMenuSubItem>
                  <SidebarMenuSubItem>
                    <SidebarMenuSubButton
                      render={<Link to="/advanced/other-settings" />}
                      isActive={pathname === "/advanced/other-settings"}
                    >
                      <span>{i18n.t("options.advanced.otherSettings.title")}</span>
                    </SidebarMenuSubButton>
                  </SidebarMenuSubItem>
                </SidebarMenuSub>
              </CollapsibleContent>
            </SidebarMenuItem>
          </CollapsibleNavGroup>
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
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
