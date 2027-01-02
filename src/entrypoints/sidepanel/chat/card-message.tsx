import type { ChatCard, ChatCardRun } from "@/utils/chat/types"
import { getLanguageDirection } from "@read-frog/definitions"
import { useAtomValue } from "jotai"
import { use, useMemo } from "react"
import { Icon } from "@/components/icon"
import { TranslateIcon } from "@/components/icons/translate-icon"
import { CustomActionLayoutView } from "@/components/layout-host/custom-action-layout-view"
import { ThemeContext } from "@/components/providers/theme-provider"
import { Bubble, BubbleContent } from "@/components/ui/base-ui/bubble"
import { MessageFooter } from "@/components/ui/base-ui/message"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { cardAnswerText } from "@/utils/chat/card"
import { findSelectionToolbarAction } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { resolveActionLayout } from "@/utils/layout-host/resolve"
import { CopyAnswerButton } from "./copy-answer-button"

// A conversation started from a question asked under a selection toolbar card
// opens with the card: the user's run of it, then its answer as the first
// answer (`followUpOpening`).

/** Translation in the interface's language, or the action's own name. */
function cardName(card: ChatCardRun): string {
  return card.source.kind === "translation" ? i18n.t("action.translation") : card.name
}

function CardIcon({ card, className }: { card: ChatCardRun; className?: string }) {
  return card.source.kind === "translation" ? (
    <TranslateIcon className={className} />
  ) : (
    <Icon icon={card.icon ?? "tabler:sparkles"} className={className} />
  )
}

/** The card the user ran on what they selected, as their message. */
export function CardRunBubble({ run }: { run: ChatCardRun }) {
  return (
    <Bubble variant="muted" align="end" className="max-w-[85%]">
      <BubbleContent className="flex items-center gap-2 rounded-lg px-3 py-2 text-base leading-relaxed">
        <CardIcon card={run} className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 break-words">{cardName(run)}</span>
      </BubbleContent>
    </Bubble>
  )
}

/**
 * An action's answer in the action's layout, as the card drew it (`design`).
 * A conversation from before cards kept theirs has it from the settings as
 * they are now: an action that is gone, or an answer of another shape, shows
 * as its fields' text.
 */
function ActionAnswer({ card, actionId }: { card: ChatCard; actionId: string }) {
  const selectionToolbar = useAtomValue(configFieldsAtomMap.selectionToolbar)
  const theme = use(ThemeContext)?.theme ?? "light"
  const design = useMemo(
    () => card.design ?? findSelectionToolbarAction(selectionToolbar, actionId),
    [card.design, selectionToolbar, actionId],
  )
  if (!design || typeof card.answer === "string") return <AnswerText card={card} />
  return (
    <CustomActionLayoutView
      source={resolveActionLayout(design)}
      outputSchema={design.outputSchema}
      value={card.answer}
      selection={card.selection}
      targetCode={card.targetCode}
      status="done"
      theme={theme}
      speakSurface="side_panel"
    />
  )
}

function AnswerText({ card }: { card: ChatCard }) {
  return (
    <p
      dir={getLanguageDirection(card.targetCode)}
      className="text-base leading-relaxed wrap-break-word whitespace-pre-wrap"
    >
      {cardAnswerText(card)}
    </p>
  )
}

/** The card's answer, as the conversation's first answer. */
export function CardAnswer({ card }: { card: ChatCard }) {
  const label = [cardName(card), card.provider].filter(Boolean).join(" · ")
  return (
    <>
      {card.source.kind === "action" ? (
        <ActionAnswer card={card} actionId={card.source.actionId} />
      ) : (
        <AnswerText card={card} />
      )}
      {/* Pulled left, so the first icon starts on the text's edge. */}
      <MessageFooter className="-ml-1.5 gap-0.5 px-0">
        <CopyAnswerButton text={cardAnswerText(card)} />
        <span className="ml-1 truncate text-sm leading-normal font-normal">{label}</span>
      </MessageFooter>
    </>
  )
}
