import type { KeyboardEvent, PointerEvent, ReactNode, SyntheticEvent } from "react"
import { useEffect, useRef, useState } from "react"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"

const REST = 50
const SWEEP_FROM = 92
const SWEEP_DELAY_MS = 350
const SWEEP_MS = 1300

const clamp = (at: number) => Math.min(97, Math.max(3, at))
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2)

/** Where the divider is as the picture opens: over to the left, and back to the middle. */
function sweepAt(ms: number): number {
  const t = Math.min(1, Math.max(0, (ms - SWEEP_DELAY_MS) / SWEEP_MS))
  return t < 0.55
    ? SWEEP_FROM + (18 - SWEEP_FROM) * ease(t / 0.55)
    : 18 + (REST - 18) * ease((t - 0.55) / 0.45)
}

const isMotionReduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

// A reader under the dialog turns its page at a click, a swipe or an arrow key anywhere in the
// document.
const contain = (event: SyntheticEvent) => event.stopPropagation()
const CONTAINED = {
  onClick: contain,
  onPointerUp: contain,
  onMouseDown: contain,
  onMouseUp: contain,
  onTouchStart: contain,
  onTouchEnd: contain,
}

const TAG_CLASS_NAME =
  "pointer-events-none absolute top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-sm leading-snug font-medium whitespace-nowrap text-white transition-opacity"

/**
 * A picture and its translation in one 4:3 frame, with a divider between them to drag. Sizes in
 * them can be in `cqw`, hundredths of the frame's width.
 */
export function Compare({
  children,
  from,
  to,
  toName,
  ready,
}: {
  /** What both have. */
  children: ReactNode
  /** What only the original has, and only the translation: each is seen on its side alone. */
  from: ReactNode
  to: ReactNode
  toName: string
  /** Everything in the picture is there: the sweep waits for it. */
  ready: boolean
}) {
  const [at, setAt] = useState(() => (isMotionReduced() ? REST : SWEEP_FROM))
  const isTouchedRef = useRef(false)

  useEffect(() => {
    let start: number | null = null
    const step = (now: number) => {
      if (isTouchedRef.current) return
      start ??= now
      setAt(sweepAt(now - start))
      if (now - start < SWEEP_DELAY_MS + SWEEP_MS) frame = requestAnimationFrame(step)
    }
    let frame = ready && !isMotionReduced() ? requestAnimationFrame(step) : 0
    return () => cancelAnimationFrame(frame)
  }, [ready])

  const moveTo = (next: number) => {
    isTouchedRef.current = true
    setAt(clamp(next))
  }
  const followPointer = ({ currentTarget, clientX }: PointerEvent<HTMLElement>) => {
    const { left, width } = currentTarget.getBoundingClientRect()
    moveTo(((clientX - left) / width) * 100)
  }
  const handleKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -5, ArrowRight: 5 }[event.key]
    if (step === undefined) return
    contain(event)
    event.preventDefault()
    moveTo(at + step)
  }

  return (
    <div
      // The picture reads left to right in every interface language, and so does the divider.
      dir="ltr"
      className={cn(
        "@container relative aspect-4/3 cursor-ew-resize touch-pan-y overflow-hidden transition-opacity duration-200 select-none",
        !ready && "opacity-0",
      )}
      {...CONTAINED}
      onPointerDown={(event) => {
        contain(event)
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        followPointer(event)
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) followPointer(event)
      }}
    >
      {children}
      <div className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }}>
        {from}
      </div>
      <div className="absolute inset-0" style={{ clipPath: `inset(0 0 0 ${at}%)` }}>
        {to}
      </div>
      <span
        className={cn(TAG_CLASS_NAME, at < 24 && "opacity-0")}
        style={{ right: `calc(${100 - at}% + 7px)` }}
      >
        {i18n.t("manga.dialog.compare.original")}
      </span>
      <span
        className={cn(TAG_CLASS_NAME, at > 68 && "opacity-0")}
        style={{ left: `calc(${at}% + 7px)` }}
      >
        {toName}
      </span>
      <div
        className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_0.5px_rgb(0_0_0/0.25)]"
        style={{ left: `${at}%` }}
      >
        <div
          role="slider"
          tabIndex={0}
          aria-label={i18n.t("manga.dialog.compare.divider")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(at)}
          onKeyDown={handleKeyDown}
          className="absolute top-1/2 left-1/2 grid size-8 -translate-1/2 place-items-center rounded-full bg-white text-zinc-700 shadow-md ring-1 ring-black/10 outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
        >
          <svg
            aria-hidden
            viewBox="0 0 20 12"
            className="w-4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M6 1.5 1.5 6 6 10.5M14 1.5 18.5 6 14 10.5" />
          </svg>
        </div>
      </div>
    </div>
  )
}
