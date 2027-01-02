import type { ParagraphGesture } from "@/types/config/translate"
import { useAtom } from "jotai"
import { useEffect, useState } from "react"
import { Switch } from "@/components/ui/base-ui/switch"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { keepLastParagraphGesture, readLastParagraphGesture } from "@/utils/last-paragraph-gesture"

/** On a phone, in the place of the hover translation row: a finger can't hover. */
export function ParagraphGestureSwitch() {
  const [translateConfig, setTranslateConfig] = useAtom(configFieldsAtomMap.pageTranslation)
  const { paragraph } = translateConfig.gestures
  const [lastGesture, setLastGesture] = useState<ParagraphGesture>("twoFingerTap")
  useEffect(() => {
    void readLastParagraphGesture().then(setLastGesture, () => {})
  }, [])
  const gesture = paragraph === "none" ? lastGesture : paragraph
  const label = `${i18n.t(`options.translation.gestures.choices.${gesture}`)} ${i18n.t("popup.translateParagraph")}`

  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[13px] font-medium">{label}</span>
      <Switch
        aria-label={label}
        checked={paragraph !== "none"}
        onCheckedChange={(on) => {
          setLastGesture(gesture)
          if (!on) void keepLastParagraphGesture(gesture)
          void setTranslateConfig((current) => ({
            gestures: { ...current.gestures, paragraph: on ? gesture : "none" },
          }))
        }}
      />
    </div>
  )
}
