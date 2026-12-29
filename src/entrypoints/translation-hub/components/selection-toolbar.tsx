import type { CSSProperties, RefObject } from "react"
import type { useTextToSpeech } from "@/hooks/use-text-to-speech"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import {
  IconDotsVertical,
  IconLoader2,
  IconPlayerStopFilled,
  IconVolume,
} from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Icon } from "@/components/icon"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/base-ui/dropdown-menu"
import { SelectionToolbarTooltip } from "@/components/ui/selection-popover/selection-tooltip"
import { SelectionCustomActionContext } from "@/entrypoints/content-runtime/selection/selection-toolbar/custom-action-button/context"
import { SelectionToolbarCustomActionTrigger } from "@/entrypoints/content-runtime/selection/selection-toolbar/custom-action-button/custom-action-trigger"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { isShown } from "@/utils/features"
import { i18n } from "@/utils/i18n"
import { canWriteText } from "@/utils/read-aloud/language"
import { getSelectionToolbarItems } from "@/utils/selection-toolbar-items"
import { measureTextControlOffset } from "@/utils/text-control-caret"
import { useRunHubAction } from "../action-run"
import { sourceLangCodeAtom } from "../atoms"
import { getShownRows, placeHubSelectionToolbar } from "./selection-toolbar-placement"

// On the toolbar and its menu: a press there keeps the selection's toolbar up.
const TOOLBAR_PART_ATTRIBUTE = "data-hub-selection-toolbar"

type HubSpeech = Pick<
  ReturnType<typeof useTextToSpeech>,
  "play" | "stop" | "isFetching" | "isPlaying"
>

interface TextareaSelection {
  start: number
  end: number
  text: string
  /** The box's text it was made in. */
  value: string
}

/**
 * The actions the hub's toolbar offers: the selection toolbar's, with a button for each one
 * pinned there. Its "more" menu lists only the others: unlike the web toolbar's, which lists every
 * shown item, it has no pins to change, so a pinned action there would only repeat its button.
 * The web toolbar's own on/off switch doesn't take them away here: it is about the toolbar on
 * pages, while the actions follow custom actions' switch.
 */
function useHubToolbarActions() {
  const config = useAtomValue(configAtom)
  return useMemo(() => {
    const pinned: SelectionToolbarCustomAction[] = []
    const more: SelectionToolbarCustomAction[] = []
    if (!isShown(config, "customActions")) return { pinned, more }
    for (const item of getSelectionToolbarItems(config)) {
      if (item.kind !== "action" || item.action.enabled === false) continue
      ;(item.pinned ? pinned : more).push(item.action)
    }
    return { pinned, more }
  }, [config])
}

function readTextareaSelection(textarea: HTMLTextAreaElement): TextareaSelection {
  const { selectionStart: start, selectionEnd: end, value } = textarea
  return { start, end, text: value.slice(start, end), value }
}

function isSameSelection(a: TextareaSelection | null, b: TextareaSelection) {
  return a?.start === b.start && a.end === b.end && a.value === b.value
}

/**
 * The textarea's selection once it is made: not while a drag is still going on, and none
 * while it is empty or only whitespace. A textarea keeps its selection while something else
 * has focus, so the toolbar stays while its "more" menu is open. Once dismissed, the toolbar
 * stays away until the selection changes or a press starts a new one. A new `value` ends the
 * selection too.
 */
function useTextareaSelection(textareaRef: RefObject<HTMLTextAreaElement | null>, value: string) {
  const [selection, setSelection] = useState<TextareaSelection | null>(null)
  // Text set from code, as the side panel sets the page's selection, fires none of the events
  // read below.
  const [selectionValue, setSelectionValue] = useState(value)
  if (selectionValue !== value) {
    setSelectionValue(value)
    setSelection(null)
  }
  // Chrome fires `select` when the box gets its focus back, as it does after an action runs,
  // which would otherwise bring the toolbar back for the selection it was dismissed from.
  const dismissedRef = useRef<TextareaSelection | null>(null)

  const dismiss = useCallback(() => {
    const textarea = textareaRef.current
    dismissedRef.current = textarea && readTextareaSelection(textarea)
    setSelection(null)
  }, [textareaRef])

  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return undefined
    let dragging = false
    // From the selected text's `dragstart` to its `dragend`: the toolbar would sit where the text
    // can be dropped.
    let draggingText = false
    let releaseTimer: number | undefined

    const read = () => {
      if (dragging || draggingText) return
      const next = readTextareaSelection(textarea)
      if (!next.text.trim()) {
        dismissedRef.current = null
        setSelection(null)
        return
      }
      if (isSameSelection(dismissedRef.current, next)) return
      dismissedRef.current = null
      setSelection((previous) => (isSameSelection(previous, next) ? previous : next))
    }
    const startDrag = (event: PointerEvent) => {
      // Only the main button selects by dragging; on macOS a right-click's menu can take the release.
      if (event.button !== 0) return
      dragging = true
      dismissedRef.current = null
      setSelection(null)
    }
    // Also where no `pointerup` comes: `pointercancel` stands in for it when the press turns into
    // a scroll or a drag of the selected text, and on macOS a Ctrl+click's context menu takes the
    // release. Read once the release is done: a click inside the selection collapses it only after
    // `pointerup`, `mouseup` and `click`, and Chrome's `selectionchange` for that comes a frame later.
    const endDrag = () => {
      if (!dragging) return
      dragging = false
      releaseTimer = window.setTimeout(read)
    }
    const startTextDrag = () => {
      draggingText = true
      setSelection(null)
    }
    const endTextDrag = () => {
      draggingText = false
      read()
    }
    const dismissOutside = (event: PointerEvent) => {
      const target = event.target
      if (
        target instanceof Node &&
        (textarea.contains(target) ||
          (target instanceof Element && target.closest(`[${TOOLBAR_PART_ATTRIBUTE}]`)))
      ) {
        return
      }
      dismiss()
    }
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss()
      else read()
    }
    // A new object for the same selection places the toolbar again.
    const relayout = () => setSelection((previous) => previous && { ...previous })

    textarea.addEventListener("pointerdown", startDrag)
    textarea.addEventListener("keyup", dismissOnEscape)
    textarea.addEventListener("select", read)
    textarea.addEventListener("input", read)
    textarea.addEventListener("scroll", relayout)
    textarea.addEventListener("dragstart", startTextDrag)
    textarea.addEventListener("dragend", endTextDrag)
    textarea.addEventListener("contextmenu", endDrag)
    document.addEventListener("pointerup", endDrag)
    document.addEventListener("pointercancel", endDrag)
    document.addEventListener("pointerdown", dismissOutside, true)
    // The box's width follows the window's, the side panel's included.
    window.addEventListener("resize", relayout)
    return () => {
      textarea.removeEventListener("pointerdown", startDrag)
      textarea.removeEventListener("keyup", dismissOnEscape)
      textarea.removeEventListener("select", read)
      textarea.removeEventListener("input", read)
      textarea.removeEventListener("scroll", relayout)
      textarea.removeEventListener("dragstart", startTextDrag)
      textarea.removeEventListener("dragend", endTextDrag)
      textarea.removeEventListener("contextmenu", endDrag)
      document.removeEventListener("pointerup", endDrag)
      document.removeEventListener("pointercancel", endDrag)
      document.removeEventListener("pointerdown", dismissOutside, true)
      window.removeEventListener("resize", relayout)
      window.clearTimeout(releaseTimer)
    }
  }, [dismiss, textareaRef])

  return { selection, dismiss }
}

/**
 * The selection toolbar of the hub's input: read aloud and the AI actions, as on web pages.
 * It sits by the selection in the part of the box that shows, and above it where below would
 * cover the box's bottom bar; where neither has room, it goes outside (`placeHubSelectionToolbar`).
 */
export function HubSelectionToolbar({
  textareaRef,
  value,
  bottomBarRef,
  speech,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>
  /** The box's text. */
  value: string
  /** The box's buttons along its bottom, which the toolbar keeps clear of. */
  bottomBarRef: RefObject<HTMLElement | null>
  /**
   * The box's own read-aloud. A reading started here plays on after the toolbar goes, on the
   * next click or key, and the box's button, or the toolbar when it is back, shows it and stops it.
   */
  speech: HubSpeech
}) {
  const { selection, dismiss } = useTextareaSelection(textareaRef, value)
  const { pinned, more } = useHubToolbarActions()
  const runAction = useRunHubAction()
  const toolbarRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null)

  // Placed again when the actions change while it shows, as from the options page: they set its
  // width.
  useLayoutEffect(() => {
    const textarea = textareaRef.current
    const toolbar = toolbarRef.current
    if (!selection || !textarea || !toolbar) {
      setPosition(null)
      return
    }
    const start = measureTextControlOffset(textarea, selection.start, "start")
    const end = measureTextControlOffset(textarea, selection.end, "end")
    const left = textarea.offsetLeft
    const top = textarea.offsetTop
    const bottom = bottomBarRef.current?.offsetTop ?? top + textarea.offsetHeight
    const shown = getShownRows(textarea)
    setPosition(
      placeHubSelectionToolbar({
        anchor: { x: left + end.left, y: top + end.top + end.lineHeight / 2 },
        toolbar: { width: toolbar.offsetWidth, height: toolbar.offsetHeight },
        inside: {
          left,
          top,
          right: left + textarea.offsetWidth,
          bottom,
          width: textarea.offsetWidth,
          height: bottom - top,
        },
        lines: { top: top + start.top, bottom: top + end.top + end.lineHeight },
        box: { top, bottom: top + textarea.offsetHeight },
        shown: { top: top + shown.top, bottom: top + shown.bottom },
      }),
    )
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `more` and `pinned` are re-run triggers, not values the effect body reads
  }, [bottomBarRef, more, pinned, selection, textareaRef])

  const contextValue = useMemo(
    () => ({
      // Read from the box when pressed: the selection the toolbar was placed for may be gone.
      openToolbarCustomAction: (actionId: string) => {
        const textarea = textareaRef.current
        if (!textarea) return
        runAction(actionId, {
          value: textarea.value,
          start: textarea.selectionStart,
          end: textarea.selectionEnd,
        })
        dismiss()
        // Back from the "more" menu: the box shows its selection only while focused.
        textarea.focus({ preventScroll: true })
      },
    }),
    [dismiss, runAction, textareaRef],
  )

  if (!selection) return null
  const style: CSSProperties = position
    ? { left: position.x, top: position.y }
    : { left: 0, top: 0, visibility: "hidden" }

  return (
    <SelectionCustomActionContext value={contextValue}>
      <div
        ref={toolbarRef}
        role="toolbar"
        aria-label={i18n.t("translationHub.selectionActions")}
        {...{ [TOOLBAR_PART_ATTRIBUTE]: "" }}
        className="absolute z-20 flex items-center overflow-hidden rounded-lg border border-border/50 bg-popover text-popover-foreground shadow-md"
        style={style}
        // The box keeps focus, and with it the selection's highlight.
        onMouseDown={(event) => event.preventDefault()}
      >
        <SpeakSelectionButton text={selection.text} speech={speech} />
        {pinned.map((action) => (
          <SelectionToolbarCustomActionTrigger
            key={action.id}
            action={action}
            showShortcut={false}
          />
        ))}
        {more.length > 0 && (
          <MoreActionsMenu
            actions={more}
            onRun={(actionId) => contextValue.openToolbarCustomAction(actionId)}
          />
        )}
      </div>
    </SelectionCustomActionContext>
  )
}

function SpeakSelectionButton({
  text,
  speech: { play, stop, isFetching, isPlaying },
}: {
  text: string
  speech: HubSpeech
}) {
  const ttsConfig = useAtomValue(configFieldsAtomMap.tts)
  const sourceLanguage = useAtomValue(sourceLangCodeAtom)
  const label = i18n.t(
    isFetching ? "speak.fetchingAudio" : isPlaying ? "action.playing" : "action.speak",
  )

  const handleClick = () => {
    if (isFetching || isPlaying) {
      stop()
      return
    }
    // As the box's own read-aloud button: the source language set here when its script can
    // write the text, else detected.
    void play(
      text,
      ttsConfig,
      sourceLanguage !== "auto" && canWriteText(sourceLanguage, text)
        ? { language: { language: sourceLanguage, source: "context" } }
        : undefined,
    ).catch(() => {})
  }

  return (
    <SelectionToolbarTooltip
      content={label}
      render={
        <button
          type="button"
          aria-label={label}
          className="flex h-7 shrink-0 cursor-pointer items-center justify-center px-2 hover:bg-muted"
          onClick={handleClick}
        />
      }
    >
      {isFetching ? (
        <IconLoader2 className="size-4.5 animate-spin" />
      ) : isPlaying ? (
        <IconPlayerStopFilled className="size-4.5" />
      ) : (
        <IconVolume className="size-4.5" />
      )}
    </SelectionToolbarTooltip>
  )
}

function MoreActionsMenu({
  actions,
  onRun,
}: {
  actions: SelectionToolbarCustomAction[]
  onRun: (actionId: string) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={i18n.t("action.moreActions")}
            title={i18n.t("action.moreActions")}
            className="flex h-7 shrink-0 cursor-pointer items-center justify-center border-l px-1.5 hover:bg-muted"
          />
        }
      >
        <IconDotsVertical className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40" {...{ [TOOLBAR_PART_ATTRIBUTE]: "" }}>
        {actions.map((action) => (
          <DropdownMenuItem key={action.id} onClick={() => onRun(action.id)}>
            <Icon icon={action.icon} className="size-4" />
            {action.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
