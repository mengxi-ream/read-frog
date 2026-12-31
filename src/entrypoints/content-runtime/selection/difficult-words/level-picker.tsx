import type { VocabLang, VocabLevel } from "@read-frog/api-contract"
import { VOCAB_LEVELS } from "@read-frog/api-contract"
import { IconX } from "@tabler/icons-react"
import { useEffect, useRef, useState } from "react"
import { NOTRANSLATE_CLASS } from "@/utils/constants/dom-labels"
import {
  SELECTION_CONTENT_OVERLAY_LAYERS,
  SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE,
} from "@/utils/constants/selection-overlay-layers"
import {
  getLevelDescription,
  getLevelLabel,
  getVocabLanguageName,
  NOT_LEARNING,
} from "@/utils/difficult-words/levels"
import { i18n } from "@/utils/i18n"
import { CLEAR_OF_IN_PAGE_PANEL } from "@/utils/in-page-panel"
import { cn } from "@/utils/styles/utils"
import { CORNER_SWAP_MS } from "./corner"

type Choice = VocabLevel | typeof NOT_LEARNING

/**
 * Asks the reader's reading level in a language the first time its words are
 * to be marked: the level is where the marking starts, and the reader's
 * clicks move it from there. Described by what one can read at it, in the
 * CEFR's terms, so it can be picked without knowing the scale. A page may be
 * in a language they are not learning: the last choice, apart from the levels.
 */
export function LevelPicker({
  lang,
  onPick,
  onPickNotLearning,
  onDismiss,
}: {
  lang: VocabLang
  /** Resolves once the level is saved; rejects when it could not be. */
  onPick: (level: VocabLevel) => Promise<void>
  /** As `onPick`, for a language the reader is not learning. */
  onPickNotLearning: () => Promise<void>
  onDismiss: () => void
}) {
  const [saving, setSaving] = useState<Choice | null>(null)
  const languageName = getVocabLanguageName(lang)
  // It may come up where the spot-check's card was, the instant that went: a
  // press in its first moments is no choice (`CORNER_SWAP_MS`).
  const shownAt = useRef(Number.POSITIVE_INFINITY)
  useEffect(() => {
    shownAt.current = performance.now()
  }, [])
  const isFresh = () => performance.now() - shownAt.current < CORNER_SWAP_MS

  const choose = (choice: Choice) => {
    if (isFresh()) return
    setSaving(choice)
    const saved = choice === NOT_LEARNING ? onPickNotLearning() : onPick(choice)
    saved.catch(() => setSaving(null))
  }

  const renderChoice = (choice: Choice, label: string, description: string) => (
    <button
      type="button"
      disabled={saving !== null}
      className={cn(
        "flex w-full cursor-pointer items-baseline gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted disabled:cursor-default",
        saving === choice && "bg-muted",
        saving !== null && saving !== choice && "opacity-50",
      )}
      onClick={() => choose(choice)}
    >
      <span
        className={cn(
          "shrink-0 text-sm font-semibold tabular-nums",
          choice === "unsure" || choice === NOT_LEARNING ? "w-auto" : "w-6",
        )}
      >
        {label}
      </span>
      <span className="min-w-0 text-xs leading-relaxed text-muted-foreground">{description}</span>
    </button>
  )

  return (
    <div
      role="dialog"
      aria-labelledby="read-frog-difficult-words-level-title"
      className={cn(
        NOTRANSLATE_CLASS,
        SELECTION_CONTENT_OVERLAY_LAYERS.selectionOverlay,
        // Short of the notices' corner: the one about the language before is up with this question.
        "pointer-events-auto fixed top-4 right-4 flex max-h-[calc(100vh-7rem)] w-[min(22rem,calc(100vw-2rem))] flex-col overflow-x-hidden overflow-y-auto rounded-xl border border-border bg-popover text-popover-foreground shadow-lg",
      )}
      style={{ marginRight: CLEAR_OF_IN_PAGE_PANEL }}
      {...{ [SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE]: "" }}
    >
      <div className="flex items-start gap-2 px-4 pt-4 pb-2">
        <div className="min-w-0 flex-1">
          <h2 id="read-frog-difficult-words-level-title" className="text-sm font-semibold">
            {i18n.t("difficultWords.level.title", [languageName])}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {i18n.t("difficultWords.level.description")}
          </p>
        </div>
        <button
          type="button"
          aria-label={i18n.t("difficultWords.level.later")}
          title={i18n.t("difficultWords.level.later")}
          className="-mt-1 -mr-1 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          onClick={() => {
            if (!isFresh()) onDismiss()
          }}
        >
          <IconX className="size-4" />
        </button>
      </div>
      {/* Where even this much of the list doesn't fit, a short or zoomed window, all of it scrolls. */}
      <ul className="flex min-h-32 flex-col gap-1 overflow-y-auto px-2 pb-2">
        {VOCAB_LEVELS.map((level) => (
          <li key={level}>
            {renderChoice(level, getLevelLabel(level), getLevelDescription(level))}
          </li>
        ))}
      </ul>
      <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
        {i18n.t("difficultWords.level.footer")}
      </p>
      <div className="border-t border-border p-2">
        {renderChoice(
          NOT_LEARNING,
          i18n.t("difficultWords.level.notLearning"),
          i18n.t("difficultWords.level.notLearningDescription", [languageName]),
        )}
      </div>
    </div>
  )
}
