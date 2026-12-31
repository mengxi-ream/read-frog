import type { ParagraphGesture } from "@/types/config/translate"
import { useAtom } from "jotai"
import { useState } from "react"
import { Switch } from "@/components/ui/base-ui/switch"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"

/** On a phone, in the place of the hover translation row: nothing hovers there. */
export function ParagraphGestureSwitch() {
  const [translateConfig, setTranslateConfig] = useAtom(configFieldsAtomMap.pageTranslation)
  const { paragraph } = translateConfig.gestures
  // The gesture a switch turned off and on again comes back to.
  const [lastGesture, setLastGesture] = useState<ParagraphGesture>("twoFingerTap")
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
          void setTranslateConfig((current) => ({
            gestures: { ...current.gestures, paragraph: on ? gesture : "none" },
          }))
        }}
      />
    </div>
  )
}
