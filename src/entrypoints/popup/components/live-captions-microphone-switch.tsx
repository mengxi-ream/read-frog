import { useAtomValue } from "jotai"
import { useEffect, useState } from "react"
import { Switch } from "@/components/ui/base-ui/switch"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import {
  getMicrophonePageUrl,
  isMicrophoneGranted,
  isMicrophoneWanted,
} from "@/utils/live-captions/microphone"
import { getServerTranslationTarget } from "@/utils/live-captions/translation-target"
import { openInNewTab } from "@/utils/navigation"

/** Whether live captions also listen to the reader, as in a meeting. */
export function LiveCaptionsMicrophoneSwitch({
  isUnavailable,
  onChange,
}: {
  /** It was asked for, and the captions that run don't hear it. */
  isUnavailable: boolean
  onChange: () => void
}) {
  const { targetCode } = useAtomValue(configFieldsAtomMap.language)
  const [isOn, setIsOn] = useState(false)

  useEffect(() => {
    // The permission can be taken back in the browser's settings.
    void Promise.all([isMicrophoneWanted.getValue(), isMicrophoneGranted()]).then(
      ([isWanted, isGranted]) => setIsOn(isWanted && isGranted),
    )
    return isMicrophoneWanted.watch(setIsOn)
  }, [])

  if (!getServerTranslationTarget(targetCode)) return null

  const change = async (next: boolean) => {
    if (next && !(await isMicrophoneGranted())) {
      await openInNewTab(getMicrophonePageUrl())
      return
    }
    await isMicrophoneWanted.setValue(next)
    onChange()
  }

  return (
    <label className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
      <span>
        {i18n.t(
          isUnavailable ? "liveCaptions.microphone.unavailable" : "liveCaptions.microphone.listen",
        )}
      </span>
      <Switch size="sm" checked={isOn} onCheckedChange={(next) => void change(next)} />
    </label>
  )
}
