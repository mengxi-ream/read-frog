import { useAtom } from "jotai"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { LanguagesConfigItem } from "../../../components/languages-config-item"

export function AutoTranslateLanguagesItem() {
  const [translateConfig, setTranslateConfig] = useAtom(configFieldsAtomMap.pageTranslation)

  return (
    <LanguagesConfigItem
      id="auto-translate-languages"
      title={i18n.t("options.translation.translationControl.autoTranslateLanguages.title")}
      description={i18n.t(
        "options.translation.translationControl.autoTranslateLanguages.description",
      )}
      buttonLabel={i18n.t(
        "options.translation.translationControl.autoTranslateLanguages.selectLanguages",
      )}
      languages={translateConfig.page.autoTranslateLanguages}
      onLanguagesChange={(autoTranslateLanguages) => {
        void setTranslateConfig({ page: { ...translateConfig.page, autoTranslateLanguages } })
      }}
    />
  )
}
