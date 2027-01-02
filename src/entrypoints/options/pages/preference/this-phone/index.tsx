import type { PageControl } from "@/utils/control-visibility"
import { useAtom } from "jotai"
import { Switch } from "@/components/ui/base-ui/switch"
import { usePatternList } from "@/hooks/use-pattern-list"
import { controlVisibilityAtoms } from "@/utils/atoms/control-visibility"
import { i18n } from "@/utils/i18n"
import { ConfigItem } from "../../../components/config-item"
import { ConfigSection } from "../../../components/config-section"
import { PatternsTable } from "../../../components/patterns-table"

/**
 * Where a control hidden from a web page on this phone is brought back. The controls' own pages
 * have the same switches, but a reader who has just hidden one doesn't know which page that is.
 */
export function ThisPhoneSection() {
  return (
    <ConfigSection id="this-phone" title={i18n.t("options.preference.thisPhone.title")}>
      <ConfigItem description={i18n.t("options.preference.thisPhone.description")} />
      <ControlRows
        control="floatingButton"
        title={i18n.t("options.floatingButton.display.visible.title")}
        sitesTitle={i18n.t("options.preference.thisPhone.floatingButtonSites")}
      />
      <ControlRows
        control="selectionToolbar"
        title={i18n.t("options.selectionToolbar.display.visible.title")}
        sitesTitle={i18n.t("options.preference.thisPhone.selectionToolbarSites")}
      />
    </ConfigSection>
  )
}

function ControlRows({
  control,
  title,
  sitesTitle,
}: {
  control: PageControl
  title: string
  sitesTitle: string
}) {
  const [{ visible, hiddenSites }, setVisibility] = useAtom(controlVisibilityAtoms[control])
  const { addPattern, removePattern } = usePatternList(hiddenSites, (nextPatterns) => {
    void setVisibility({ hiddenSites: nextPatterns })
  })

  return (
    <>
      <ConfigItem title={title}>
        <Switch
          aria-label={title}
          checked={visible}
          onCheckedChange={(checked) => {
            void setVisibility({ visible: checked })
          }}
        />
      </ConfigItem>
      {hiddenSites.length > 0 && (
        <ConfigItem orientation="vertical" title={sitesTitle}>
          <PatternsTable
            patterns={hiddenSites}
            onAddPattern={addPattern}
            onRemovePattern={removePattern}
            placeholderText={i18n.t("options.floatingButton.display.disabledSites.enterUrlPattern")}
            tableHeaderText={i18n.t("options.floatingButton.display.disabledSites.urlPattern")}
          />
        </ConfigItem>
      )}
    </>
  )
}
