import { useAtom } from "jotai"
import { Switch } from "@/components/ui/base-ui/switch"
import { useFeatureOn } from "@/hooks/use-feature-on"
import { useMangaAccess } from "@/hooks/use-manga-access"
import { usePatternList } from "@/hooks/use-pattern-list"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { ConfigItem } from "../../../components/config-item"
import { ConfigSection } from "../../../components/config-section"
import { PatternsTable } from "../../../components/patterns-table"

/**
 * Whether the buttons come out on the pictures of a translated page, and the sites they don't on.
 * Picture translation is in manga translation's beta: nobody else sees anything of it.
 */
export function PicturesSection() {
  const [imageTranslation, setImageTranslation] = useAtom(configFieldsAtomMap.imageTranslation)
  const { allowed } = useMangaAccess()
  const isOn = useFeatureOn("imageTranslation")
  const { buttonsVisible, buttonsHiddenPatterns } = imageTranslation
  const { addPattern, removePattern } = usePatternList(buttonsHiddenPatterns, (patterns) => {
    void setImageTranslation({ buttonsHiddenPatterns: patterns })
  })
  if (!allowed || !isOn) return null

  return (
    <ConfigSection id="picture-translation" title={i18n.t("options.translation.pictures.title")}>
      <ConfigItem
        id="picture-buttons"
        title={i18n.t("options.translation.pictures.buttons.title")}
        description={i18n.t("options.translation.pictures.buttons.description")}
      >
        <Switch
          aria-label={i18n.t("options.translation.pictures.buttons.title")}
          checked={buttonsVisible}
          onCheckedChange={(checked) => {
            void setImageTranslation({ buttonsVisible: checked })
          }}
        />
      </ConfigItem>
      <ConfigItem
        id="picture-buttons-hidden-sites"
        orientation="vertical"
        title={i18n.t("options.translation.pictures.hiddenSites.title")}
        description={i18n.t("options.translation.pictures.hiddenSites.description")}
      >
        <PatternsTable
          patterns={buttonsHiddenPatterns}
          onAddPattern={addPattern}
          onRemovePattern={removePattern}
          placeholderText={i18n.t("options.floatingButton.display.disabledSites.enterUrlPattern")}
          tableHeaderText={i18n.t("options.floatingButton.display.disabledSites.urlPattern")}
        />
      </ConfigItem>
    </ConfigSection>
  )
}
