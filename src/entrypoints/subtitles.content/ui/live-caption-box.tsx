import type { CaptionRow, LiveCaptionDisplay } from "@/utils/live-captions/caption-display"
import { useAtomValue, useSetAtom } from "jotai"
import { useEffect, useLayoutEffect, useRef } from "react"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { getLanguageDirectionAndLang } from "@/utils/content/language-direction"
import {
  diffRow,
  selectLiveCaptionDisplay,
  splitGraphemes,
  splitWords,
} from "@/utils/live-captions/caption-display"
import { liveCaptionDisplayAtom } from "../atoms"
import { subtitlesHoveredAtom } from "../learning/atoms"
import { getTextStyleVars } from "./subtitle-lines"

/** Fade the box out after this long with no new caption; the next line brings it back. */
const RF_LIVE_CAPTION_SILENCE_MS = 5_000
/** A batch of newly appended source words fades in one after another, this far apart. */
const WORD_STAGGER_MS = 110
/** A rewritten translation fades in grapheme by grapheme, this far apart... */
const CHAR_STAGGER_MS = 28
/** ...up to this total delay, past which the whole change fades at once. */
const STAGGER_CAP_MS = 420

/**
 * Drives one row's host node imperatively: appends newly spoken units, keeps a
 * rewritten prefix still and fades only the changed tail, swaps sentence blocks,
 * and shifts the host up with translateY so only the last line shows. The box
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
  const stagger = sep === " " ? WORD_STAGGER_MS : CHAR_STAGGER_MS
  const split = sep === " " ? splitWords : splitGraphemes

  const span = (className: string, text: string) => {
    const node = document.createElement("span")
    node.className = className
    node.textContent = text
    return node
  }

  // Shift the host so its last wrapped line sits in the one-line window.
  const settle = (animate: boolean) => {
    const lineHeight = Number.parseFloat(getComputedStyle(rowEl).lineHeight) || rowEl.clientHeight
    const hiddenLines = Math.max(0, Math.round(host.offsetHeight / lineHeight) - 1)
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

  const addPieces = (pieces: string[], leading: boolean) => {
    const reduced = isReduced()
    // When a change is too big to stagger within the cap, fade it all at once instead.
    const spread = pieces.length * stagger <= STAGGER_CAP_MS * 2
    pieces.forEach((piece, index) => {
      const node = span(
        reduced ? "rf-lc-w" : "rf-lc-w rf-lc-in",
        (index || leading ? sep : "") + piece,
      )
      if (!reduced && spread)
        node.style.animationDelay = `${Math.min(index * stagger, STAGGER_CAP_MS)}ms`
      state.inner?.appendChild(node)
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
 * row; each row is a one-line window the text scrolls up through. Reads the
 * structured live-caption lines, lets `selectLiveCaptionDisplay` pick what each
 * row shows, and animates the difference. Normal video subtitles do not use it.
 */
export function LiveCaptionBox() {
  const lines = useAtomValue(liveCaptionDisplayAtom)
  const { style } = useAtomValue(configFieldsAtomMap.videoSubtitles)
  const language = useAtomValue(configFieldsAtomMap.language)
  const setHovered = useSetAtom(subtitlesHoveredAtom)
  const { displayMode, translationPosition, container } = style

  const boxRef = useRef<HTMLDivElement>(null)
  const srcRowRef = useRef<HTMLDivElement>(null)
  const srcHostRef = useRef<HTMLDivElement>(null)
  const zhRowRef = useRef<HTMLDivElement>(null)
  const zhHostRef = useRef<HTMLDivElement>(null)
  const animators = useRef<{
    src?: ReturnType<typeof createRowAnimator>
    zh?: ReturnType<typeof createRowAnimator>
  }>({})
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
  const showTranslation = displayMode !== "originalOnly"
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

    // Only ended/silence (lines === null) clears the rows; otherwise the selection
    // carries the last frame forward so the translation row holds and never regresses.
    const view = lines
      ? selectLiveCaptionDisplay(lines, shownRef.current)
      : { original: null, translation: null }
    shownRef.current = view
    if (showMain) animators.current.src?.sync(view.original)
    if (showTranslation) animators.current.zh?.sync(view.translation)

    const box = boxRef.current
    if (box) box.dataset.idle = "false"
    clearTimeout(silenceTimer.current)
    silenceTimer.current = setTimeout(() => {
      if (box) box.dataset.idle = "true"
    }, RF_LIVE_CAPTION_SILENCE_MS)
  }, [lines, showMain, showTranslation])

  const { dir, lang } = getLanguageDirectionAndLang(language.targetCode)

  return (
    <div
      ref={boxRef}
      className="rf-live-caption-box pointer-events-auto"
      style={{ backgroundColor: `rgba(0, 0, 0, ${container.backgroundOpacity / 100})` }}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <div className="rf-live-caption-line">
        <div
          ref={srcRowRef}
          className="subtitles-main rf-live-caption-row"
          style={{
            ...getTextStyleVars(style.main),
            order: translationAbove ? 2 : 1,
            display: showMain ? undefined : "none",
          }}
        >
          <div ref={srcHostRef} className="rf-live-caption-host" />
        </div>
        <div
          ref={zhRowRef}
          className="subtitles-translation rf-live-caption-row"
          style={{
            ...getTextStyleVars(style.translation),
            order: translationAbove ? 1 : 2,
            display: showTranslation ? undefined : "none",
          }}
          dir={dir}
          lang={lang}
        >
          <div ref={zhHostRef} className="rf-live-caption-host" />
        </div>
      </div>
    </div>
  )
}
