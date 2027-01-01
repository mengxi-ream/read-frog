import type { PageGesture, ParagraphGesture } from "@/types/config/translate"
import { useAtom } from "jotai"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/base-ui/tabs"
import { PAGE_GESTURES, PARAGRAPH_GESTURES } from "@/types/config/translate"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { keepLastParagraphGesture } from "@/utils/last-paragraph-gesture"
import { ConfigItem } from "../../../components/config-item"
import { ConfigSection } from "../../../components/config-section"

/** On a phone, in the place of hover translation: a finger can't hover. */
export function GesturesSection() {
  const [translateConfig, setTranslateConfig] = useAtom(configFieldsAtomMap.pageTranslation)
  const { gestures } = translateConfig

  return (
    <ConfigSection id="translation-gestures" title={i18n.t("options.translation.gestures.title")}>
      <GestureItem
        title={i18n.t("options.translation.gestures.paragraph.title")}
        description={i18n.t("options.translation.gestures.paragraph.description")}
        choices={PARAGRAPH_GESTURES}
        value={gestures.paragraph}
        onChange={(paragraph) => {
          if (paragraph === "none") void keepLastParagraphGesture(gestures.paragraph)
          void setTranslateConfig({ gestures: { ...gestures, paragraph } })
        }}
      />
      <GestureItem
        title={i18n.t("options.translation.gestures.page.title")}
        description={i18n.t("options.translation.gestures.page.description")}
        choices={PAGE_GESTURES}
        value={gestures.page}
        onChange={(page) => {
          void setTranslateConfig({ gestures: { ...gestures, page } })
        }}
      />
    </ConfigSection>
  )
}

type Gesture = ParagraphGesture | PageGesture

function getGestureName(gesture: Gesture): string {
  return i18n.t(`options.translation.gestures.choices.${gesture}`)
}

function GestureItem<T extends Gesture>({
  title,
  description,
  choices,
  value,
  onChange,
}: {
  title: string
  description: string
  choices: readonly T[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <ConfigItem orientation="vertical" title={title} description={description}>
      <Tabs value={value} onValueChange={(next: T) => onChange(next)}>
        <TabsList
          aria-label={title}
          className="w-full max-lg:group-data-horizontal/tabs:h-auto max-lg:group-data-horizontal/tabs:min-h-8"
        >
          {choices.map((choice) => (
            <TabsTrigger
              key={choice}
              value={choice}
              className="max-lg:h-auto max-lg:flex-auto max-lg:self-stretch max-lg:whitespace-normal"
            >
              {getGestureName(choice)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </ConfigItem>
  )
}
