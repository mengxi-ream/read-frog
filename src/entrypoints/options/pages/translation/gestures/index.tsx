import type { PageGesture, ParagraphGesture } from "@/types/config/translate"
import { useAtom } from "jotai"
import { useEffect, useState } from "react"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/base-ui/tabs"
import { useFeatureOn } from "@/hooks/use-feature-on"
import { useMangaAccess } from "@/hooks/use-manga-access"
import { PAGE_GESTURES, PARAGRAPH_GESTURES } from "@/types/config/translate"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { isFourFingerTapTaken } from "@/utils/four-finger-tap"
import { i18n } from "@/utils/i18n"
import { keepLastParagraphGesture } from "@/utils/last-paragraph-gesture"
import { ConfigItem } from "../../../components/config-item"
import { ConfigSection } from "../../../components/config-section"

/** On a phone, in the place of hover translation: a finger can't hover. */
export function GesturesSection() {
  const [translateConfig, setTranslateConfig] = useAtom(configFieldsAtomMap.pageTranslation)
  const { gestures } = translateConfig
  const { allowed } = useMangaAccess()
  const hasPictures = useFeatureOn("imageTranslation") && allowed
  const [isTaken, setIsTaken] = useState(false)
  useEffect(() => {
    void isFourFingerTapTaken().then(setIsTaken, () => {})
  }, [])

  return (
    <ConfigSection id="translation-gestures" title={i18n.t("options.translation.gestures.title")}>
      <GestureItem
        title={i18n.t("options.translation.gestures.paragraph.title")}
        description={i18n.t("options.translation.gestures.paragraph.description")}
        note={hasPictures && i18n.t("options.translation.gestures.paragraph.onPicture")}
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
        note={i18n.t(`options.translation.gestures.page.${isTaken ? "isTaken" : "mayBeTaken"}`)}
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
  note,
  choices,
  value,
  onChange,
}: {
  title: string
  description: string
  /** On a line of its own. */
  note: string | false
  choices: readonly T[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <ConfigItem
      orientation="vertical"
      title={title}
      description={
        <>
          <p>{description}</p>
          {note && <p>{note}</p>}
        </>
      }
    >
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
