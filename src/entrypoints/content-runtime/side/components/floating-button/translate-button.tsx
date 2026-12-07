import type { FloatingButtonSide } from "@/types/config/floating-button"
import { IconCheck } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { TranslateIcon } from "@/components/icons/translate-icon"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { cn } from "@/utils/styles/utils"
import { enablePageTranslationAtom } from "../../atoms"
import HiddenButton from "./components/hidden-button"

export default function TranslateButton({
  className,
  side = "right",
  expanded = false,
}: {
  className?: string
  side?: FloatingButtonSide
  expanded?: boolean
}) {
  const translationState = useAtomValue(enablePageTranslationAtom)
  const isEnabled = translationState.enabled

  return (
    <HiddenButton
      icon={<TranslateIcon className="size-5" />}
      label={i18n.t("options.floatingButton.tooltips.togglePageTranslation")}
      className={className}
      side={side}
      expanded={expanded}
      onClick={() => {
        void sendMessage("tryToSetEnablePageTranslationOnContentScript", { enabled: !isEnabled })
      }}
    >
      <IconCheck
        className={cn(
          "absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full bg-success text-white",
          isEnabled ? "block" : "hidden",
        )}
      />
    </HiddenButton>
  )
}
