import type { LanguageTag } from "@read-frog/definitions"
import type { LanguageItem } from "@/components/language-combobox-options"
import { Combobox as ComboboxPrimitive } from "@base-ui/react"
import { languageTagSchema } from "@read-frog/definitions"
import { IconArrowRight, IconChevronDown } from "@tabler/icons-react"
import { useAtom, useAtomValue } from "jotai"
import { useMemo } from "react"
import { filterLanguage } from "@/components/language-combobox-options"
import { Button } from "@/components/ui/base-ui/button"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/base-ui/combobox"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { detectedCodeAtom } from "@/utils/atoms/detected-code"
import { i18n } from "@/utils/i18n"
import { getLanguageLabel, getLanguageName } from "@/utils/language-labels"

function createLanguageItem(code: LanguageTag): LanguageItem<LanguageTag> {
  return {
    value: code,
    label: getLanguageLabel(code),
    name: getLanguageName(code),
  }
}

// On a phone a name wraps instead of being cut, as most do on a 360px screen, and both boxes grow
// with the taller one.
const langSelectorTriggerClasses =
  "!h-14 w-30 rounded-lg pr-2 gap-1 justify-between bg-transparent touch-wide:h-auto! touch-wide:min-h-14 touch-wide:w-auto touch-wide:min-w-0 touch-wide:flex-1 touch-wide:py-1.5"

const langSelectorContentClasses = "flex flex-col items-start text-base font-medium min-w-0 flex-1"

function LanguageComboboxTrigger({
  label,
  subtitle,
  ariaLabel,
}: {
  label: string
  subtitle: string
  ariaLabel: string
}) {
  return (
    <ComboboxPrimitive.Trigger
      render={
        <Button
          type="button"
          variant="outline"
          className={langSelectorTriggerClasses}
          aria-label={ariaLabel}
          title={label}
        />
      }
    >
      <div className={langSelectorContentClasses}>
        <span className="w-full truncate text-left touch-wide:wrap-anywhere touch-wide:break-keep touch-wide:whitespace-normal">
          {label}
        </span>
        <span className="text-sm text-neutral-500">{subtitle}</span>
      </div>
      <IconChevronDown className="size-4 text-muted-foreground" />
    </ComboboxPrimitive.Trigger>
  )
}

export default function LanguageOptionsSelector() {
  const [language, setLanguage] = useAtom(configFieldsAtomMap.language)
  const detectedCode = useAtomValue(detectedCodeAtom)
  const targetLanguageItems = useMemo(() => languageTagSchema.options.map(createLanguageItem), [])
  const sourceLanguageItems = useMemo<LanguageItem[]>(
    () => [
      {
        value: "auto",
        label: getLanguageLabel(detectedCode),
        name: getLanguageName(detectedCode),
      },
      ...targetLanguageItems,
    ],
    [detectedCode, targetLanguageItems],
  )
  const currentSourceItem = useMemo(
    () =>
      sourceLanguageItems.find((item) => item.value === language.sourceCode) ??
      sourceLanguageItems[0] ??
      null,
    [language.sourceCode, sourceLanguageItems],
  )
  const currentTargetItem = useMemo(
    () => targetLanguageItems.find((item) => item.value === language.targetCode) ?? null,
    [language.targetCode, targetLanguageItems],
  )

  const handleSourceLangChange = (item: LanguageItem | null) => {
    if (!item || item.value === language.sourceCode) return
    void setLanguage({ sourceCode: item.value })
  }

  const handleTargetLangChange = (item: LanguageItem | null) => {
    if (!item || item.value === "auto" || item.value === language.targetCode) return
    void setLanguage({ targetCode: item.value })
  }

  const sourceLangLabel =
    language.sourceCode === "auto"
      ? `${currentSourceItem?.label ?? getLanguageLabel(detectedCode)} (auto)`
      : (currentSourceItem?.label ?? getLanguageLabel(language.sourceCode))

  const targetLangLabel = currentTargetItem?.label ?? getLanguageLabel(language.targetCode)

  return (
    <div className="flex items-center justify-between touch-wide:items-stretch touch-wide:gap-1">
      <Combobox
        value={currentSourceItem}
        onValueChange={handleSourceLangChange}
        items={sourceLanguageItems}
        filter={filterLanguage}
        autoHighlight
      >
        <LanguageComboboxTrigger
          label={sourceLangLabel}
          subtitle={
            language.sourceCode === "auto" ? i18n.t("popup.autoLang") : i18n.t("popup.sourceLang")
          }
          ariaLabel={i18n.t("popup.sourceLang")}
        />
        <ComboboxContent className="w-72 rounded-lg shadow-md">
          <ComboboxInput
            showTrigger={false}
            placeholder={i18n.t("translationHub.searchLanguages")}
          />
          <ComboboxList>
            {(item: LanguageItem) => (
              <ComboboxItem key={item.value} value={item}>
                {item.label}
                {item.value === "auto" && <AutoLangCell />}
              </ComboboxItem>
            )}
          </ComboboxList>
          <ComboboxEmpty>{i18n.t("translationHub.noLanguagesFound")}</ComboboxEmpty>
        </ComboboxContent>
      </Combobox>
      <IconArrowRight className="h-4 w-4 text-neutral-500 touch-wide:shrink-0 touch-wide:self-center" />
      <Combobox
        value={currentTargetItem}
        onValueChange={handleTargetLangChange}
        items={targetLanguageItems}
        filter={filterLanguage}
        autoHighlight
      >
        <LanguageComboboxTrigger
          label={targetLangLabel}
          subtitle={i18n.t("popup.targetLang")}
          ariaLabel={i18n.t("popup.targetLang")}
        />
        <ComboboxContent className="w-72 rounded-lg shadow-md">
          <ComboboxInput
            showTrigger={false}
            placeholder={i18n.t("translationHub.searchLanguages")}
          />
          <ComboboxList>
            {(item: LanguageItem<LanguageTag>) => (
              <ComboboxItem key={item.value} value={item}>
                {item.label}
              </ComboboxItem>
            )}
          </ComboboxList>
          <ComboboxEmpty>{i18n.t("translationHub.noLanguagesFound")}</ComboboxEmpty>
        </ComboboxContent>
      </Combobox>
    </div>
  )
}

function AutoLangCell() {
  return (
    <span className="flex items-center rounded-full bg-neutral-200 px-1 text-xs dark:bg-neutral-800">
      auto
    </span>
  )
}
