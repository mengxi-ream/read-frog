import { useAtomValue } from "jotai"
import { useEffect } from "react"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { cn } from "@/utils/styles/utils"
import { popupModeSwitchAtom } from "../atoms/popup-mode-switch"
import TranslateButton from "./translate-button"
import { TranslateWithModeMenu } from "./translate-with-mode-menu"
import TranslationModeSelector from "./translation-mode-selector"

const log = createLogger("popup/translate-controls")

/**
 * The Translate button and the switch between translation's two modes, as this install's arm of
 * the popup-mode-switch experiment has them while it runs. Both arms count as seen from here, on
 * the same terms: the controls are on screen, whether or not anyone uses them.
 */
export function TranslateControls() {
  const experiment = useAtomValue(popupModeSwitchAtom)
  const hasArm = experiment !== null
  const shownArm = experiment?.running ? experiment.variant : null

  useEffect(() => {
    if (!hasArm) return
    void sendMessage("popupModeSwitchShown", { armShown: shownArm !== null }).catch(
      (error: unknown) => {
        log.warn("Could not report what the popup showed of the experiment", { error })
      },
    )
  }, [hasArm, shownArm])

  return (
    // The buttons the popup is for: 48 high in a phone's toolbar popup, in both arms. The test
    // arm's one button also holds the mode's name, so its text is smaller: bigger cuts "Show
    // Original" in Russian.
    <div
      className={cn(
        "touch-wide:[&_button]:h-12",
        shownArm === "test" ? "touch-wide:[&_button]:text-[13px]" : "touch-wide:[&_button]:text-lg",
      )}
    >
      {shownArm === "test" ? (
        <TranslateWithModeMenu />
      ) : (
        <div className="flex w-full items-center gap-2">
          <TranslationModeSelector />
          <TranslateButton className="min-w-0 flex-1" />
        </div>
      )}
    </div>
  )
}
