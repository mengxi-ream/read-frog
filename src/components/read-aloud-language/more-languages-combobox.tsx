import type { LanguageTag } from "@read-frog/definitions"
import type { ComponentProps } from "react"
import type { LanguageItem } from "@/components/language-combobox-options"
import type { ReadAloudLanguage } from "@/utils/read-aloud/language"
import { useMemo } from "react"
import { AutoBadge } from "@/components/language-combobox"
import { filterLanguage, getLanguageItems } from "@/components/language-combobox-options"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/base-ui/combobox"
import { i18n } from "@/utils/i18n"
import { useResolvedLanguage } from "./read-aloud-language-menu"

interface MoreLanguagesComboboxProps extends Pick<
  ComponentProps<typeof ComboboxContent>,
  "anchor" | "container" | "positionerClassName"
> {
  onClose: () => void
  resolveAuto: () => Promise<ReadAloudLanguage>
  picked: LanguageTag | null
  /** Null picks Auto. */
  onPick: (language: LanguageTag | null) => void
}

// "More languages…" in a "Read aloud in" menu: every language, searchable,
// with Auto first, as the language pickers list them. It opens in the menu's
// place, at the same anchor, and is mounted only while open.
export function MoreLanguagesCombobox({
  onClose,
  resolveAuto,
  picked,
  onPick,
  anchor,
  container,
  positionerClassName,
}: MoreLanguagesComboboxProps) {
  const auto = useResolvedLanguage(resolveAuto)
  const autoLanguage = auto?.language ?? undefined
  const items = useMemo(
    () => getLanguageItems(autoLanguage, autoLanguage ? undefined : i18n.t("speak.auto")),
    [autoLanguage],
  )

  return (
    <Combobox
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      items={items}
      value={items.find((item) => item.value === (picked ?? "auto")) ?? null}
      onValueChange={(item) => {
        if (!item) return
        onClose()
        onPick(item.value === "auto" ? null : item.value)
      }}
      filter={filterLanguage}
      autoHighlight
    >
      <ComboboxContent
        anchor={anchor}
        container={container}
        positionerClassName={positionerClassName}
        className="w-64"
      >
        <ComboboxInput showTrigger={false} placeholder={i18n.t("translationHub.searchLanguages")} />
        <ComboboxList>
          {(item: LanguageItem) => (
            <ComboboxItem key={item.value} value={item}>
              {item.label}
              {item.value === "auto" &&
                (autoLanguage ? (
                  <AutoBadge />
                ) : (
                  <span className="text-muted-foreground">{i18n.t("speak.fallbackVoice")}</span>
                ))}
            </ComboboxItem>
          )}
        </ComboboxList>
        <ComboboxEmpty>{i18n.t("translationHub.noLanguagesFound")}</ComboboxEmpty>
      </ComboboxContent>
    </Combobox>
  )
}
