import type { CSSProperties } from "react"
import type { SubtitleTextStyle } from "@/types/config/subtitles"
import type { CaptionRow, LiveCaptionDisplay } from "@/utils/live-captions/caption-display"
import { useAtomValue, useSetAtom } from "jotai"
import { useEffect, useLayoutEffect, useRef } from "react"
import { subtitlesHoveredAtom } from "@/entrypoints/subtitles.content/learning/atoms"
import { getTextStyleVars } from "@/entrypoints/subtitles.content/ui/subtitle-lines"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import {
  DEFAULT_FONT_SCALE,
  DEFAULT_SUBTITLE_COLOR,
  SUBTITLES_VIEW_CLASS,
} from "@/utils/constants/subtitles"
import { getLanguageDirectionAndLang } from "@/utils/content/language-direction"
import {
  diffRow,
  selectLiveCaptionDisplay,
  selectVisibleRows,
  splitGraphemes,
  splitWords,
} from "@/utils/live-captions/caption-display"
import { READER_SPEAKER } from "@/utils/live-captions/caption-words"
import { liveCaptionAtom } from "../atoms"
import { LiveCaptionEndCard } from "./live-caption-end-card"
import { LiveCaptionStatusPill } from "./live-caption-status-pill"
import { createRowRoller } from "./row-roller"

/** Fade the box out after this long with no new caption; the next line brings it back. */
const RF_LIVE_CAPTION_SILENCE_MS = 5_000
/** A long sentence takes a second line; past that its start scrolls away. */
const MAX_ROW_LINES = 2

/**
 * The translation is what is read here, so the original steps back: smaller and dimmer, as long as
 * its size and colour are the defaults. A style the reader chose is left as it is.
 */
const QUIET_ORIGINAL = { fontScale: 82, color: "rgba(255, 255, 255, 0.76)" }
function getOriginalStyle(main: SubtitleTextStyle): SubtitleTextStyle {
  const untouched =
    main.fontScale === DEFAULT_FONT_SCALE &&
    main.color.toUpperCase() === DEFAULT_SUBTITLE_COLOR.toUpperCase()
  return untouched ? { ...main, ...QUIET_ORIGINAL } : main
}

/**
 * Drives one row's host node imperatively: appends newly spoken units, keeps a
 * rewritten prefix still and fades only the changed tail, swaps sentence blocks,
 * and shifts the host up with translateY so the sentence's last lines show. The box
 * component asks the pure `diffRow` what changed; this turns that into DOM.
 */
export function createRowAnimator(
  host: HTMLElement,
  rowEl: HTMLElement,
  sep: " " | "",
  isReduced: () => boolean,
) {
  const state: { key: string | null; text: string; inner: HTMLElement | null } = {
    key: null,
    text: "",
    inner: null,
  }
  const split = sep === " " ? splitWords : splitGraphemes

  const span = (className: string, text: string) => {
    const node = document.createElement("span")
    node.className = className
    node.textContent = text
    return node
  }

  // The window is as tall as the sentence needs, and the host shifts so its last lines sit in it.
  const settle = (animate: boolean) => {
    const lineHeight = Number.parseFloat(getComputedStyle(rowEl).lineHeight) || rowEl.clientHeight
    const countLines = (element: HTMLElement | null) =>
      Math.round((element?.offsetHeight ?? 0) / lineHeight)
    const shownLines = Math.min(MAX_ROW_LINES, Math.max(1, countLines(state.inner)))
    rowEl.style.setProperty("--rf-lc-lines", String(shownLines))
    const hiddenLines = Math.max(0, countLines(host) - shownLines)
    const transform = hiddenLines ? `translateY(${-hiddenLines * lineHeight}px)` : ""
    if (!animate || isReduced()) {
      host.style.transition = "none"
      host.style.transform = transform
      host.getBoundingClientRect() // force reflow so the jump commits before transitions return
      host.style.transition = ""
    } else {
      host.style.transform = transform
    }
  }

  // All at once: text that is here must not wait for an animation.
  const addPieces = (pieces: string[], leading: boolean) => {
    const className = isReduced() ? "rf-lc-w" : "rf-lc-w rf-lc-in"
    pieces.forEach((piece, index) => {
      state.inner?.appendChild(span(className, (index || leading ? sep : "") + piece))
    })
  }

  const openBlock = () => {
    const block = document.createElement("div")
    block.className = "rf-lc-blk"
    host.appendChild(block)
    state.inner = block
  }

  const sync = (row: CaptionRow | null) => {
    if (!row?.text) {
      host.textContent = ""
      state.key = row?.key ?? null
      state.text = ""
      state.inner = null
      settle(false)
      return
    }
    const { text } = row
    if (state.key !== row.key || !state.inner) {
      // A new sentence: keep only the previous block so it slides up with the new one.
      if (host.firstChild) {
        while (host.children.length > 1) host.firstChild?.remove()
        settle(false)
      }
      openBlock()
      addPieces(split(text), false)
    } else if (text !== state.text) {
      const patch = diffRow({ key: state.key, text: state.text }, { key: row.key, text }, split)
      if (patch.kind === "append") {
        addPieces(patch.units, true)
      } else if (patch.kind === "rewrite") {
        state.inner.textContent = ""
        if (patch.keepChars)
          state.inner.appendChild(span("rf-lc-w", text.slice(0, patch.keepChars)))
        if (patch.tail) addPieces(sep === " " ? [patch.tail] : splitGraphemes(patch.tail), false)
      }
    }
    state.key = row.key
    state.text = text
    settle(true)
  }

  return { sync }
}

/**
 * The live-caption overlay. A fixed box with one source row and one translation
 * row; each row is a window of one or two lines the text scrolls up through. Reads the
 * structured live-caption lines, lets `selectLiveCaptionDisplay` pick what each
 * row shows, and animates the difference. Normal video subtitles do not use it.
 */
export function LiveCaptionBox() {
  const caption = useAtomValue(liveCaptionAtom)
  const lines = caption?.lines ?? null
  const words = caption?.words
  const notice = caption?.notice
  const { style } = useAtomValue(configFieldsAtomMap.videoSubtitles)
  const language = useAtomValue(configFieldsAtomMap.language)
  const { displayMode } = useAtomValue(configFieldsAtomMap.liveCaptions)
  const setHovered = useSetAtom(subtitlesHoveredAtom)
  const { translationPosition, container } = style

  const boxRef = useRef<HTMLDivElement>(null)
  const srcRowRef = useRef<HTMLDivElement>(null)
  const srcHostRef = useRef<HTMLDivElement>(null)
  const zhRowRef = useRef<HTMLDivElement>(null)
  const zhHostRef = useRef<HTMLDivElement>(null)
  const animators = useRef<{
    src?: ReturnType<typeof createRowAnimator>
    zh?: ReturnType<typeof createRowAnimator>
  }>({})
  const rollers = useRef<{
    original: ReturnType<typeof createRowRoller>
    translation: ReturnType<typeof createRowRoller>
  }>(undefined)
  /** Once a second person or the reader has spoken, until the words are cleared. */
  const hasSpeakersRef = useRef(false)
  const reducedRef = useRef(false)
  const silenceTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // What the last frame showed, so the translation row can advance without going back.
  const shownRef = useRef<LiveCaptionDisplay>({ original: null, translation: null })

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)")
    const update = () => {
      reducedRef.current = query.matches
    }
    update()
    query.addEventListener("change", update)
    return () => query.removeEventListener("change", update)
  }, [])

  // A box removed under the pointer never sees it leave.
  useEffect(() => () => setHovered(false), [setHovered])

  const showMain = displayMode !== "translationOnly"
  const translationAbove = translationPosition === "above"

  useLayoutEffect(() => {
    const isReduced = () => reducedRef.current
    if (srcHostRef.current && srcRowRef.current)
      animators.current.src ??= createRowAnimator(
        srcHostRef.current,
        srcRowRef.current,
        " ",
        isReduced,
      )
    if (zhHostRef.current && zhRowRef.current)
      animators.current.zh ??= createRowAnimator(zhHostRef.current, zhRowRef.current, "", isReduced)

    const showBox = (hasText: boolean) => {
      const box = boxRef.current
      clearTimeout(silenceTimer.current)
      if (box) box.dataset.idle = String(!hasText)
      if (!hasText) return
      silenceTimer.current = setTimeout(() => {
        if (box) box.dataset.idle = "true"
      }, RF_LIVE_CAPTION_SILENCE_MS)
    }

    if (words && srcHostRef.current && srcRowRef.current && zhHostRef.current && zhRowRef.current) {
      rollers.current ??= {
        original: createRowRoller(srcHostRef.current, srcRowRef.current, isReduced),
        translation: createRowRoller(zhHostRef.current, zhRowRef.current, isReduced),
      }
      const isShown = words.original.length > 0 || words.translation.length > 0
      const all = [...words.original, ...words.translation].filter(
        ({ speaker }) => speaker !== undefined,
      )
      const [first] = all
      // One voice needs no number, and the words keep the room it would take.
      hasSpeakersRef.current =
        isShown &&
        (hasSpeakersRef.current ||
          all.some(({ speaker }) => speaker !== first?.speaker || speaker === READER_SPEAKER))
      boxRef.current?.toggleAttribute("data-speakers", hasSpeakersRef.current)
      const original = displayMode === "bilingual" ? words.original : []
      rollers.current.original.sync(original)
      rollers.current.translation.sync(words.translation)
      showBox(original.length > 0 || words.translation.length > 0)
      return
    }
    rollers.current = undefined

    // Only silence, a new run or the end (no lines) clears the rows; otherwise the selection
    // carries the last frame forward so the translation row holds and never regresses.
    const view = lines?.length
      ? selectLiveCaptionDisplay(lines, shownRef.current)
      : { original: null, translation: null }
    shownRef.current = view
    const rows = selectVisibleRows(view, displayMode)
    animators.current.src?.sync(rows.original)
    const translationRow = notice ? { key: "notice", text: notice } : rows.translation
    animators.current.zh?.sync(translationRow)

    // Translation only, a first sentence still being translated leaves nothing to show.
    showBox(Boolean(rows.original ?? translationRow))
  }, [lines, words, notice, displayMode])

  const originalStyle = getOriginalStyle(style.main)
  // As wide in both rows, whatever their text sizes, so that their words line up.
  const getGutterVars = ({ fontScale }: SubtitleTextStyle) =>
    ({
      "--rf-lc-gutter": `${(1.75 * Math.max(originalStyle.fontScale, style.translation.fontScale)) / fontScale}em`,
    }) as CSSProperties

  const { dir, lang } = getLanguageDirectionAndLang(language.targetCode)

  return (
    <div
      className={`${SUBTITLES_VIEW_CLASS} rf-live-caption-view pointer-events-none flex w-full flex-col items-center gap-1.5 pb-3`}
    >
      {caption?.status && <LiveCaptionStatusPill status={caption.status} />}
      {caption?.end && <LiveCaptionEndCard end={caption.end} />}
      <div
        ref={boxRef}
        // Before the first words, and after the last, it would leave a gap under what is said here.
        hidden={
          !!caption?.end || caption?.status === "connecting" || caption?.status === "listening"
        }
        className="rf-live-caption-box pointer-events-auto"
        data-rolling={words ? "" : undefined}
        style={{ backgroundColor: `rgba(0, 0, 0, ${container.backgroundOpacity / 100})` }}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
      >
        <div className="rf-live-caption-line">
          <div
            ref={srcRowRef}
            className="subtitles-main rf-live-caption-row"
            style={{
              ...getTextStyleVars(originalStyle),
              ...getGutterVars(originalStyle),
              order: translationAbove ? 2 : 1,
              display: showMain ? undefined : "none",
            }}
            lang={caption?.language}
          >
            <div ref={srcHostRef} className="rf-live-caption-host" />
          </div>
          <div
            ref={zhRowRef}
            className="subtitles-translation rf-live-caption-row"
            style={{
              ...getTextStyleVars(style.translation),
              ...getGutterVars(style.translation),
              order: translationAbove ? 1 : 2,
            }}
            dir={dir}
            lang={lang}
          >
            <div ref={zhHostRef} className="rf-live-caption-host" />
          </div>
        </div>
      </div>
    </div>
  )
}
