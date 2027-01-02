import { IconExclamationCircle, IconLoader2, IconSubtitlesAi } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { use, useState } from "react"
import { PlanBadge } from "@/components/badges/plan-badge"
import { Button } from "@/components/ui/base-ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { SUBTITLES_SOURCE } from "@/utils/constants/subtitles"
import { i18n } from "@/utils/i18n"
import { ShadowWrapperContext } from "@/utils/react-shadow-host/create-shadow-host"
import { cn } from "@/utils/styles/utils"
import { setAiSubtitlesToastAnchor } from "@/utils/subtitles/toast"
import {
  aiSubtitlesLoadedAtom,
  subtitlesSourceAtom,
  subtitlesStore,
  subtitlesVisibleAtom,
} from "../../../atoms"
import { useSubtitlesUI } from "../../subtitles-ui-context"
import { SubtitlesSettingsItem } from "./subtitles-settings-item"
import { useAiSubtitlesRowHint } from "./use-ai-subtitles-row-hint"

export function RequestAiSubtitlesItem() {
  const { supportsAiSubtitles } = useSubtitlesUI()
  // Only a player that can ask for AI subtitles watches its video for the estimate.
  return supportsAiSubtitles ? <RequestAiSubtitlesRow /> : null
}

function RequestAiSubtitlesRow() {
  const [requesting, setRequesting] = useState(false)
  const { requestAiSubtitles } = useSubtitlesUI()
  const shadowWrapper = use(ShadowWrapperContext)
  const source = useAtomValue(subtitlesSourceAtom, { store: subtitlesStore })
  const isVisible = useAtomValue(subtitlesVisibleAtom, { store: subtitlesStore })
  const loaded = useAtomValue(aiSubtitlesLoadedAtom, { store: subtitlesStore })
  const hint = useAiSubtitlesRowHint()
  const buttonId = "read-frog-request-ai-subtitles"

  const aiSource = source === SUBTITLES_SOURCE.AI
  const showsAi = aiSource && isVisible
  // The request can be another's: the player's prompt, or this row before the menu closed.
  const pending = requesting || (showsAi && !loaded)
  const usingAi = showsAi && !pending
  const label = usingAi
    ? i18n.t("subtitles.usingAiSubtitles")
    : i18n.t("subtitles.requestAiSubtitles")
  // Before the click the reader sees the plan the account lacks or what the wait would be; the
  // spinner takes its place after. The AI source outlives subtitles turned off: a new video or a
  // failed request goes back to native, so while it holds, this video's AI subtitles are made or
  // being made, and a click picks them up without that wait.
  const shownHint = pending || aiSource ? null : hint

  const handleRequest = async () => {
    if (pending || usingAi) {
      return
    }

    setRequesting(true)

    try {
      await requestAiSubtitles()
    } finally {
      setRequesting(false)
    }
  }

  return (
    <SubtitlesSettingsItem
      icon={<IconSubtitlesAi className={cn("size-3.5", usingAi && "text-primary")} />}
      label={
        <span className="inline-flex items-center gap-1.5">
          <span className="truncate">{label}</span>
          <Tooltip>
            <TooltipTrigger render={<span className="inline-flex shrink-0 items-center" />}>
              <IconExclamationCircle className="size-3.5 text-muted-foreground" />
            </TooltipTrigger>
            <TooltipContent
              container={shadowWrapper}
              className="max-w-64 border border-border bg-popover text-popover-foreground"
            >
              {i18n.t("subtitles.aiSubtitlesHint")}
            </TooltipContent>
          </Tooltip>
        </span>
      }
      labelFor={buttonId}
    >
      <Button
        id={buttonId}
        // Anchors the refusal toast, so "you need a plan" lands on the control
        // that was pressed instead of in the far corner of the page.
        ref={setAiSubtitlesToastAnchor}
        type="button"
        variant="ghost-secondary"
        size={shownHint ? "sm" : "icon-sm"}
        // Its 1px border and 6px padding (or the icon's centring) inset what it shows by 7px;
        // pulling it out by as much lines that up with the switches below.
        className={cn(
          "-mr-1.75",
          shownHint && "px-1.5",
          shownHint?.kind === "estimate" && "text-xs font-light text-muted-foreground tabular-nums",
        )}
        onClick={handleRequest}
        disabled={pending || usingAi}
      >
        {pending && <IconLoader2 className="size-3.5 animate-spin" />}
        {shownHint?.kind === "estimate" && shownHint.text}
        {/* Inert inside the button: a click asks, and the refusal's toast offers the next step,
            logging in or upgrading. */}
        {shownHint?.kind === "plan" && <PlanBadge plan={shownHint.plan} />}
      </Button>
    </SubtitlesSettingsItem>
  )
}
