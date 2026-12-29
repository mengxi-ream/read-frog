import { useAtomValue } from "jotai"
import { useEffect } from "react"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { popupModeSwitchAtom } from "../atoms/popup-mode-switch"
import TranslateButton from "./translate-button"
import { TranslateWithModeMenu } from "./translate-with-mode-menu"
import TranslationModeSelector from "./translation-mode-selector"

const log = createLogger("popup/translate-controls")

/**
 * The Translate button and the switch between translation's two modes, as this install's arm of
 * the popup-mode-switch experiment has them. Both arms count as seen from here, on the same
 * terms: the controls are on screen, whether or not anyone uses them.
 */
export function TranslateControls() {
  const enrollment = useAtomValue(popupModeSwitchAtom)
  const firstShown = enrollment !== null && !enrollment.exposed

  useEffect(() => {
    if (!firstShown) return
    void sendMessage("popupModeSwitchShown").catch((error: unknown) => {
      log.warn("Could not report the experiment arm shown", { error })
    })
  }, [firstShown])

  if (enrollment?.variant === "test") return <TranslateWithModeMenu />

  return (
    <div className="flex w-full items-center gap-2">
      <TranslationModeSelector />
      <TranslateButton className="min-w-0 flex-1" />
    </div>
  )
}
