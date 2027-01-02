import type { SelectionToolbarInlineError } from "./inline-error"
import { IconAlertCircle } from "@tabler/icons-react"
import { BuiltInAiRequestId } from "@/components/built-in-ai-request-id"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/base-ui/alert"
import { Button } from "@/components/ui/base-ui/button"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { cn } from "@/utils/styles/utils"

export function SelectionToolbarErrorAlert({
  className,
  error,
  onUseMachineTranslation,
}: {
  className?: string
  error: SelectionToolbarInlineError | null
  /** Offered to a guest Built-in AI refused. Left out where machine translation is no substitute. */
  onUseMachineTranslation?: () => void
}) {
  if (!error) {
    return null
  }

  const { action, requestId } = error
  const offersMachineTranslation = !!onUseMachineTranslation && error.isLogInRefusal === true
  const actionButton = action && (
    <Button
      size="sm"
      variant="outline"
      className={cn(!offersMachineTranslation && "col-start-3 row-span-2 row-start-1 self-center")}
      // Content scripts cannot use chrome.tabs — route through the background.
      onClick={() => void sendMessage("openPage", { url: action.url, active: true })}
    >
      {action.label}
    </Button>
  )

  return (
    <div className={cn("px-4 pb-4", className)}>
      <Alert
        variant="destructive"
        // The action gets a grid column of its own rather than `AlertAction`,
        // which floats over a fixed 72px gutter: in a popover that shrinks to
        // 320px, a long localized title or label would slide underneath it.
        className={cn(
          action && !offersMachineTranslation && "has-[>svg]:grid-cols-[auto_1fr_auto]",
        )}
      >
        <IconAlertCircle className="size-4" />
        <AlertTitle>{error.title}</AlertTitle>
        <AlertDescription className="col-start-2">
          {error.description}
          {requestId && <BuiltInAiRequestId requestId={requestId} className="mt-1.5" />}
        </AlertDescription>
        {offersMachineTranslation ? (
          <div className="col-start-2 mt-2 flex flex-wrap gap-2">
            {actionButton}
            <Button size="sm" variant="outline" onClick={onUseMachineTranslation}>
              {i18n.t("hostedAi.builtInAiPrompt.useMachineTranslation")}
            </Button>
          </div>
        ) : (
          actionButton
        )}
      </Alert>
    </div>
  )
}
