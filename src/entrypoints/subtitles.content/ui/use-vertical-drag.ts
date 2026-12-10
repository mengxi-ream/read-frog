import type { RefObject } from "react"
import type { SubtitlePosition } from "../atoms"
import { useAtom, useAtomValue, useSetAtom } from "jotai"
import { useEffect, useEffectEvent, useRef, useState } from "react"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { DEFAULT_SUBTITLE_POSITION } from "@/utils/constants/subtitles"
import { getContainingShadowRoot } from "@/utils/host/dom/node"
import { subtitlesPositionAtom } from "../atoms"
import { subtitlesHeldAtom } from "../learning/atoms"
import { shownControlsHeightAtom, stableSubtitlePositionAtom } from "../position-experiment/atoms"
import { getStableBottomPercent } from "../position-experiment/stable-position"
import { countSubtitleUse } from "../position-experiment/stats"
import { useSubtitlesUI } from "./subtitles-ui-context"
import { useControlsInfo } from "./use-controls-visible"

const BASE_FONT_RATIO = 0.03
const MAX_LAYOUT_RETRY_FRAMES = 120

/** A drag that ends closer than this to where the box was seen moved nothing, in percent. */
const SAME_PLACE_PERCENT = 0.01

interface SubtitleWindowStyle {
  width: number
  height: number
  fontSize: number
}

export interface SubtitlePositionStyle {
  top?: string
  bottom?: string
}

interface Rects {
  container: HTMLDivElement
  videoContainer: HTMLElement
  containerRect: DOMRect
  videoRect: DOMRect
}

interface AnchorPositionContext {
  videoRect: DOMRect
  containerRect: DOMRect
  controlsVisible: boolean
  controlsHeight: number
}

function getVideoContainer(element: HTMLElement): HTMLElement | null {
  const rootNode = getContainingShadowRoot(element)
  const shadowHost = rootNode?.host as HTMLElement | undefined
  return shadowHost?.parentElement ?? null
}

function getRects(containerRef: RefObject<HTMLDivElement | null>): Rects | null {
  const container = containerRef.current
  if (!container) return null

  const videoContainer = getVideoContainer(container)
  if (!videoContainer) return null

  return {
    container,
    videoContainer,
    containerRect: container.getBoundingClientRect(),
    videoRect: videoContainer.getBoundingClientRect(),
  }
}

function calculateAnchorPosition(ctx: AnchorPositionContext): SubtitlePosition {
  const { videoRect, containerRect, controlsVisible, controlsHeight } = ctx
  const videoHeight = videoRect.height

  const subtitleTop = containerRect.top - videoRect.top
  const subtitleCenter = subtitleTop + containerRect.height / 2
  const midPoint = videoHeight / 2

  const anchor = subtitleCenter < midPoint ? "top" : "bottom"

  if (anchor === "top") {
    const percent = (subtitleTop / videoHeight) * 100
    return { percent: Math.max(0, percent), anchor: "top" }
  }

  const subtitleBottom = videoHeight - (containerRect.bottom - videoRect.top)
  const subtitleBottomPercent = (subtitleBottom / videoHeight) * 100
  const controlsOffsetPercent = controlsVisible ? (controlsHeight / videoHeight) * 100 : 0
  const percent = subtitleBottomPercent - controlsOffsetPercent

  return { percent: Math.max(0, percent), anchor: "bottom" }
}

export function useVerticalDrag() {
  const { controlsConfig, containerShrinkRatio, subtitlePositionExperiment } = useSubtitlesUI()
  const windowRef = useRef<HTMLDivElement>(null)
  const { controlsVisible: liveControlsVisible, controlsHeight } = useControlsInfo(
    windowRef,
    controlsConfig,
  )
  // The subtitle-position experiment's test arm keeps the box still above where the
  // controls are, shown or not, rather than making room for them as they come and go. It
  // needs their height while they're hidden, so it keeps the last one measured while they
  // showed; until there is one, the box makes room as before.
  const [shownControlsHeight, setShownControlsHeight] = useAtom(shownControlsHeightAtom)
  const stableArm = useAtomValue(stableSubtitlePositionAtom) && subtitlePositionExperiment === true
  useEffect(() => {
    if (subtitlePositionExperiment && liveControlsVisible && controlsHeight > 0) {
      setShownControlsHeight(controlsHeight)
    }
  }, [controlsHeight, liveControlsVisible, setShownControlsHeight, subtitlePositionExperiment])

  // The box makes room for the player's controls, which show and hide as the
  // pointer moves, except while the subtitles are held: then it stays where it
  // was shown, so the words never move out from under the pointer. The pointer
  // reaching the box often shows the controls in the same render.
  const held = useAtomValue(subtitlesHeldAtom)
  const [controlsVisible, setControlsVisible] = useState(liveControlsVisible)
  if (!held && controlsVisible !== liveControlsVisible) {
    setControlsVisible(liveControlsVisible)
  }
  const setVideoSubtitles = useSetAtom(configFieldsAtomMap.videoSubtitles)
  const containerRef = useRef<HTMLDivElement>(null)
  const handleRef = useRef<HTMLDivElement>(null)
  const isDraggingRef = useRef(false)
  const startYRef = useRef(0)
  const startPositionRef = useRef<SubtitlePosition>(DEFAULT_SUBTITLE_POSITION)
  const dragOriginRef = useRef<SubtitlePosition>(DEFAULT_SUBTITLE_POSITION)
  const dragStartSeenRef = useRef<SubtitlePosition>(DEFAULT_SUBTITLE_POSITION)
  const [position, setPosition] = useAtom(subtitlesPositionAtom)
  const [isDragging, setIsDragging] = useState(false)
  const [windowStyle, setWindowStyle] = useState<SubtitleWindowStyle>({
    width: 0,
    height: 0,
    fontSize: 16,
  })

  // The test arm's bottom edge, or null when the box makes room for the controls as before.
  const stableBottomPercent =
    stableArm && position.anchor === "bottom" && windowStyle.height > 0
      ? getStableBottomPercent({
          userPercent: position.percent,
          controlsHeight: shownControlsHeight ?? 0,
          playerHeight: windowStyle.height,
        })
      : null

  /** Where the box is seen, as a position: in the test arm it may be above the one saved. */
  function getSeenPosition(): SubtitlePosition {
    return stableBottomPercent === null
      ? { ...position }
      : { anchor: "bottom", percent: stableBottomPercent }
  }

  const updateWindowStyle = useEffectEvent(() => {
    const rects = getRects(containerRef)
    if (!rects) return

    const shrinkRatio = containerShrinkRatio?.(rects.videoContainer) ?? 1

    setWindowStyle({
      width: rects.videoRect.width,
      height: rects.videoRect.height,
      fontSize: rects.videoRect.height * BASE_FONT_RATIO * shrinkRatio,
    })
  })

  const onPointerDown = useEffectEvent((e: PointerEvent) => {
    if (e.button !== 0) return
    handleRef.current?.setPointerCapture(e.pointerId)
    isDraggingRef.current = true
    setIsDragging(true)
    startYRef.current = e.clientY
    dragOriginRef.current = { ...position }
    // Held above the controls, the box may sit higher than the position saved: the drag
    // starts from where it is seen.
    startPositionRef.current = getSeenPosition()
    dragStartSeenRef.current = getSeenPosition()
    e.preventDefault()
    e.stopPropagation()
  })

  const onPointerMove = useEffectEvent((e: PointerEvent) => {
    if (!isDraggingRef.current) return

    const rects = getRects(containerRef)
    if (!rects) return

    const { videoRect, containerRect } = rects
    const videoHeight = videoRect.height

    // Calculate deltaY relative to video container height
    const deltaY = e.clientY - startYRef.current
    const deltaPercent = (deltaY / videoHeight) * 100

    // Calculate new position based on current anchor
    const isBottomAnchor = startPositionRef.current.anchor === "bottom"
    let newPercent = isBottomAnchor
      ? startPositionRef.current.percent - deltaPercent
      : startPositionRef.current.percent + deltaPercent

    // In the experiment's test arm the controls never push the box up, and it never goes
    // below them.
    const makesRoomForControls = controlsVisible && !stableArm
    const reservedHeight =
      makesRoomForControls && startPositionRef.current.anchor === "bottom" ? controlsHeight : 0
    const maxPercent = ((videoHeight - containerRect.height - reservedHeight) / videoHeight) * 100
    const minPercent =
      stableArm && isBottomAnchor
        ? getStableBottomPercent({
            userPercent: 0,
            controlsHeight: shownControlsHeight ?? 0,
            playerHeight: videoHeight,
          })
        : 0
    newPercent = Math.max(minPercent, Math.min(maxPercent, newPercent))

    // Check if we need to switch anchor (crossed midline)
    const newAnchorPosition = calculateAnchorPosition({
      videoRect,
      containerRect,
      controlsVisible: makesRoomForControls,
      controlsHeight,
    })

    // If the anchor changed, restart the drag from here in the new anchor
    if (newAnchorPosition.anchor !== startPositionRef.current.anchor) {
      startPositionRef.current = newAnchorPosition
      startYRef.current = e.clientY
      setPosition(newAnchorPosition)
      return
    }

    setPosition({ ...startPositionRef.current, percent: newPercent })
  })

  const onPointerUp = useEffectEvent(() => {
    if (!isDraggingRef.current) return
    isDraggingRef.current = false
    setIsDragging(false)

    // A drag that leaves the box where it was seen keeps the position the reader saved. In
    // the test arm that may be below where the box shows, and a push down against the
    // controls, or a twitch, would otherwise save the spot just above them in its place,
    // which outlives the experiment and is too high for the control rule.
    const seen = getSeenPosition()
    const start = dragStartSeenRef.current
    const moved =
      seen.anchor !== start.anchor || Math.abs(seen.percent - start.percent) >= SAME_PLACE_PERCENT
    if (moved) {
      countSubtitleUse("drags")
    } else {
      setPosition(dragOriginRef.current)
    }
    void setVideoSubtitles({ position: moved ? position : dragOriginRef.current })
  })

  const clampPosition = useEffectEvent(() => {
    const rects = getRects(containerRef)
    if (!rects) return

    const { videoRect, containerRect } = rects
    const maxPercent = ((videoRect.height - containerRect.height) / videoRect.height) * 100
    const clampedPercent = Math.max(0, Math.min(maxPercent, position.percent))

    if (position.percent !== clampedPercent) {
      setPosition({ ...position, percent: clampedPercent })
    }
  })

  const setupListeners = useEffectEvent(() => {
    const handle = handleRef.current
    const container = containerRef.current
    if (!handle || !container) return undefined

    handle.addEventListener("pointerdown", onPointerDown)
    handle.addEventListener("pointermove", onPointerMove)
    handle.addEventListener("pointerup", onPointerUp)
    handle.addEventListener("lostpointercapture", onPointerUp)

    const resizeObserver = new ResizeObserver(() => {
      updateWindowStyle()
      clampPosition()
    })

    // The host may still be detached or unlaid-out on mount — x.com rebuilds the
    // player around it — and a resize observer bound to nothing leaves the
    // subtitle window at zero size, which collapses positioning and dragging.
    let frame = 0
    let attempts = 0
    const observeVideoContainer = () => {
      const videoContainer = getVideoContainer(container)
      if (videoContainer && videoContainer.getBoundingClientRect().height > 0) {
        resizeObserver.observe(videoContainer)
        updateWindowStyle()
        return
      }

      if (attempts++ < MAX_LAYOUT_RETRY_FRAMES) {
        frame = requestAnimationFrame(observeVideoContainer)
      }
    }
    observeVideoContainer()

    return () => {
      cancelAnimationFrame(frame)
      handle.removeEventListener("pointerdown", onPointerDown)
      handle.removeEventListener("pointermove", onPointerMove)
      handle.removeEventListener("pointerup", onPointerUp)
      handle.removeEventListener("lostpointercapture", onPointerUp)
      resizeObserver.disconnect()
    }
  })

  useEffect(() => {
    return setupListeners()
  }, [])

  const controlsOffsetPercent =
    controlsVisible && position.anchor === "bottom" && windowStyle.height > 0
      ? (controlsHeight / windowStyle.height) * 100
      : 0

  const positionStyle: SubtitlePositionStyle =
    position.anchor === "top"
      ? { top: `${position.percent}%`, bottom: "unset" }
      : {
          bottom: `${stableBottomPercent ?? position.percent + controlsOffsetPercent}%`,
          top: "unset",
        }

  // For the experiment's counts: each time the controls came up, and each time the box
  // moved because they came or went. Both count only while the experiment counts use, and
  // only from the first render with the player and its controls measured: a box mounting
  // (subtitles turned back on) goes from unmeasured to measured with nothing on screen
  // showing or moving, as it is invisible until then.
  const measured = windowStyle.height > 0 && controlsHeight > 0
  const lastLiveControlsVisibleRef = useRef<boolean | null>(null)
  useEffect(() => {
    if (!measured) return
    if (liveControlsVisible && lastLiveControlsVisibleRef.current === false) {
      countSubtitleUse("control_shows")
    }
    lastLiveControlsVisibleRef.current = liveControlsVisible
  }, [liveControlsVisible, measured])

  const lastPlacementRef = useRef<{ controlsVisible: boolean; bottom?: string } | null>(null)
  useEffect(() => {
    if (!measured) return
    const last = lastPlacementRef.current
    if (last && last.controlsVisible !== controlsVisible && last.bottom !== positionStyle.bottom) {
      countSubtitleUse("moves")
    }
    lastPlacementRef.current = { controlsVisible, bottom: positionStyle.bottom }
  }, [controlsVisible, measured, positionStyle.bottom])

  return {
    refs: { window: windowRef, container: containerRef, handle: handleRef },
    windowStyle,
    positionStyle,
    isDragging,
  }
}
