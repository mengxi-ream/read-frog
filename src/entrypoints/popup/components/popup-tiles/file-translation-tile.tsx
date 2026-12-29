import { useAtomValue } from "jotai"
import { fileText } from "@/components/icons/animated/defs"
import { Tooltip, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { env } from "@/env"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { getBlogLocaleFromUILanguage } from "@/utils/blog"
import { getFeatureDescription, getFeatureTitle } from "@/utils/feature-text"
import { openInNewTab } from "@/utils/navigation"
import { TileButton, TileTooltipContent } from "./tile"

/** Opens the website's File Translation page, in the interface's language. */
export function FileTranslationTile() {
  const uiLanguage = useAtomValue(configFieldsAtomMap.uiLanguage)

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <TileButton
            icon={fileText}
            label={getFeatureTitle("fileTranslation")}
            onClick={() => {
              // The blog's locales are the website's: its pages sit under the same prefixes.
              const locale = getBlogLocaleFromUILanguage(uiLanguage)
              void openInNewTab(new URL(`/${locale}/file-translation`, env.WXT_WEBSITE_URL).href)
            }}
          />
        }
      />
      <TileTooltipContent>{getFeatureDescription("fileTranslation")}</TileTooltipContent>
    </Tooltip>
  )
}
