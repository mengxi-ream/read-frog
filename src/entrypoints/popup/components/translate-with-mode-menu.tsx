import type { TranslationMode } from "@/types/config/translate"
import { IconChevronDown } from "@tabler/icons-react"
import { useAtom, useAtomValue } from "jotai"
import { Button } from "@/components/ui/base-ui/button"
import { ButtonGroup } from "@/components/ui/base-ui/button-group"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/base-ui/dropdown-menu"
import { TRANSLATION_MODES } from "@/types/config/translate"
import { trackTranslationModeChanged } from "@/utils/analytics"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { getTranslationOnlyBlockedReason } from "@/utils/providers/translation-only-gate"
import { cn } from "@/utils/styles/utils"
import TranslateButton from "./translate-button"

/**
 * The Translate button with the mode's name in its right half, which opens a menu of the two
 * modes. The name is not a badge on Translate itself: there, clicking it would translate, and it
 * could not stay once the button says "Show Original".
 */
export function TranslateWithModeMenu() {
  const [{ mode }, setTranslateConfig] = useAtom(configFieldsAtomMap.pageTranslation)
  const translationOnlyBlockedReason = getTranslationOnlyBlockedReason(useAtomValue(configAtom))
  const modeName = i18n.t(`popup.translationModeMenu.${mode}.name`)

  const switchMode = (nextMode: TranslationMode) => {
    if (nextMode === mode) return
    void setTranslateConfig({ mode: nextMode })
    void trackTranslationModeChanged({ translation_mode: nextMode, surface: "popup" })
  }

  return (
    <ButtonGroup className="w-full">
      <TranslateButton className="flex-1 border-r-0" />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              aria-label={i18n.t("options.translation.preference.translationMode.switched", [
                modeName,
              ])}
              // On the dark theme's light button, this half's own shadow already draws the line.
              className="relative gap-1 pr-2 pl-3 before:absolute before:inset-y-1.5 before:left-0 before:w-px before:bg-primary-foreground/25 dark:before:hidden"
            />
          }
        >
          <span className="text-primary-foreground/80">{modeName}</span>
          <IconChevronDown className="opacity-80" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuRadioGroup value={mode} onValueChange={switchMode}>
            {TRANSLATION_MODES.map((item) => {
              const blockedReason = item === "translationOnly" ? translationOnlyBlockedReason : null
              return (
                <DropdownMenuRadioItem
                  key={item}
                  value={item}
                  disabled={blockedReason !== null}
                  closeOnClick
                  // Only a blocked mode's name fades: the line under it says why, so it has to
                  // stay readable.
                  className="items-start py-1.5 data-disabled:opacity-100"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span
                      className={cn(
                        "text-[13px] font-medium",
                        blockedReason !== null && "opacity-50",
                      )}
                    >
                      {i18n.t(`popup.translationModeMenu.${item}.name`)}
                    </span>
                    <span className="text-[11px] leading-snug text-muted-foreground">
                      {blockedReason ?? i18n.t(`popup.translationModeMenu.${item}.description`)}
                    </span>
                  </span>
                </DropdownMenuRadioItem>
              )
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  )
}
