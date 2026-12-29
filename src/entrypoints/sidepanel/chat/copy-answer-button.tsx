import { IconCheck, IconCopy } from "@tabler/icons-react"
import { useCopyFeedback } from "@/components/built-in-ai-request-id"
import { Button } from "@/components/ui/base-ui/button"
import { i18n } from "@/utils/i18n"

/** Copies an answer's text, and says so for a moment. */
export function CopyAnswerButton({ text }: { text: string }) {
  const { copied, copy } = useCopyFeedback()
  const label = copied ? i18n.t("action.copied") : i18n.t("action.copy")
  return (
    <Button
      variant="ghost-secondary"
      size="icon-sm"
      aria-label={label}
      title={label}
      onClick={() => copy(text)}
    >
      {copied ? <IconCheck className="text-success" /> : <IconCopy />}
    </Button>
  )
}
