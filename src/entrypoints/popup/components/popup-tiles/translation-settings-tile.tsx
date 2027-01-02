import { useAtomValue } from "jotai"
import { adjustmentsHorizontal } from "@/components/icons/animated/defs"
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/base-ui/drawer"
import { Tooltip, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { useFeatureOn } from "@/hooks/use-feature-on"
import { getFeatureTitle } from "@/utils/feature-text"
import { i18n } from "@/utils/i18n"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { isMangaPageAtom } from "../../atoms/manga"
import { holdPopupMinHeight, releasePopupMinHeight } from "../../popup-height"
import { AlwaysTranslate } from "../always-translate"
import { AlwaysTranslateManga } from "../always-translate-manga"
import Hotkey from "../node-translation-hotkey-selector"
import { ParagraphGestureSwitch } from "../paragraph-gesture-switch"
import { SiteControlToggle } from "../site-control-toggle"
import { TileButton, TileTooltipContent } from "./tile"

/**
 * The browser sizes the popup window to its content, and the drawer is out of flow, so the
 * popup is held at this height while the drawer is open: enough for its three switches.
 */
const DRAWER_MIN_HEIGHT = 380
/** A manga page has one more, with the gap before it. */
const MANGA_ROW_HEIGHT = 32

function GroupTitle({ children }: { children: string }) {
  return <p className="text-xs font-medium text-muted-foreground">{children}</p>
}

/**
 * The switches that used to sit under the translate button, in a drawer like simple mode's:
 * this site's (Read Frog off here, always translate it) and page translation's hover
 * translation, or on a phone its gesture. Always there, as turning Read Frog off on a site has to be found whatever
 * simple mode turned off. On a manga page there is one more switch, for the site's manga.
 */
export function TranslationSettingsTile() {
  const pageTranslationOn = useFeatureOn("pageTranslation")
  const isMangaPage = useAtomValue(isMangaPageAtom)
  const title = i18n.t("popup.translationSettings.title")

  return (
    <Drawer
      onOpenChange={(open) => {
        if (!open) return
        const mangaRow = isMangaPage ? MANGA_ROW_HEIGHT : 0
        holdPopupMinHeight("translationSettings", DRAWER_MIN_HEIGHT + mangaRow)
      }}
      onOpenChangeComplete={(open) => {
        // Only once the drawer is gone, so the window does not shrink under it as it slides out.
        if (!open) releasePopupMinHeight("translationSettings")
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <DrawerTrigger render={<TileButton icon={adjustmentsHorizontal} label={title} />} />
          }
        />
        <TileTooltipContent>{i18n.t("popup.translationSettings.tooltip")}</TileTooltipContent>
      </Tooltip>
      {/* The default top margin and 80vh cap are for a tall window; the popup is not one. */}
      <DrawerContent className="data-[swipe-direction=down]:mt-4 data-[swipe-direction=down]:max-h-[calc(100vh-1rem)]">
        <DrawerHeader className="pt-3 pb-3">
          <DrawerTitle>{title}</DrawerTitle>
        </DrawerHeader>
        <DrawerBody className="px-4 pb-4" data-base-ui-swipe-ignore="">
          <div className="flex flex-col gap-3">
            <GroupTitle>{i18n.t("popup.translationSettings.thisSite")}</GroupTitle>
            <SiteControlToggle />
            {pageTranslationOn && <AlwaysTranslate />}
            <AlwaysTranslateManga />
            {pageTranslationOn && (
              <>
                <div className="pt-1">
                  <GroupTitle>{getFeatureTitle("pageTranslation")}</GroupTitle>
                </div>
                {isPhoneOrTabletBrowser() ? <ParagraphGestureSwitch /> : <Hotkey />}
              </>
            )}
          </div>
        </DrawerBody>
      </DrawerContent>
    </Drawer>
  )
}
