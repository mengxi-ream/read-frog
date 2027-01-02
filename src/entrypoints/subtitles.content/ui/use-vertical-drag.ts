import type { RefObject } from "react"
import type { SubtitlePosition } from "../atoms"
import { useAtom, useAtomValue } from "jotai"
import { useEffect, useEffectEvent, useRef, useState } from "react"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { DEFAULT_SUBTITLE_POSITION } from "@/utils/constants/subtitles"
import { getContainingShadowRoot } from "@/utils/host/dom/node"
import { subtitlesPositionAtom } from "../atoms"
import { subtitlesHeldAtom } from "../learning/atoms"
import { holdToDrag } from "./hold-to-drag"
import { useSubtitlesUI } from "./subtitles-ui-context"
import { useControlsInfo } from "./use-controls-visible"

const BASE_FONT_RATIO = 0.03
const MAX_LAYOUT_RETRY_FRAMES = 120

/** How close to the player's bottom edge a box that keeps still can go, in px. */
const KEEP_STILL_MIN_BOTTOM_PX = 8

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

/** The lowest bottom edge of a box that keeps still, in percent of the player's height. */
function getKeepStillMinPercent(playerHeight: number): number {
  return playerHeight > 0 ? (KEEP_STILL_MIN_BOTTOM_PX / playerHeight) * 100 : 0
}

export function useVerticalDrag() {
  const { controlsConfig, containerShrinkRatio, phonePlayer } = useSubtitlesUI()
  const windowRef = useRef<HTMLDivElement>(null)
  const { controlsVisible: liveControlsVisible, controlsHeight } = useControlsInfo(
    windowRef,
    controlsConfig,
  )
  // The box makes room for the player's controls, which show and hide as the
  // pointer moves, except while the subtitles are held: then it stays where it
  // was shown, so the words never move out from under the pointer. The pointer
  // reaching the box often shows the controls in the same render.
  const held = useAtomValue(subtitlesHeldAtom)
  const [controlsVisible, setControlsVisible] = useState(liveControlsVisible)
  if (!held && controlsVisible !== liveControlsVisible) {
    setControlsVisible(liveControlsVisible)
  }
  const [videoSubtitles, setVideoSubtitles] = useAtom(configFieldsAtomMap.videoSubtitles)
  // Kept still, a box in the lower half ignores the controls, and may sit over them.
  const keepStill = videoSubtitles.style.keepStillWhenControlsAppear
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

  const makesRoomForControls = controlsVisible && !keepStill
  const controlsPercent =
    makesRoomForControls && position.anchor === "bottom" && windowStyle.height > 0
      ? (controlsHeight / windowStyle.height) * 100
      : 0
  // A phone's player is too low to lift the box by all of it: just clear of the controls, or it
  // ends up under the buttons at the top.
  const liftsByControls = makesRoomForControls && !phonePlayer

  /**
   * Where the box is seen, as a position, leaving aside a lift by the controls. It may be above
   * the one saved, which can be lower than a box goes that keeps still, or that only keeps clear
   * of a phone player's controls.
   */
  function getSeenPosition(): SubtitlePosition {
    if (position.anchor === "top") return { ...position }
    const lowest = keepStill
      ? getKeepStillMinPercent(windowStyle.height)
      : phonePlayer
        ? controlsPercent
        : 0
    return { anchor: "bottom", percent: Math.max(position.percent, lowest) }
  }

  const updateWindowStyle = useEffectEvent(() => {
    const rects = getRects(containerRef)
    if (!rects) return

    const shrinkRatio = containerShrinkRatio?.(rects.videoContainer) ?? 1

    setWindowStyle({
      width: rects.videoRect.width,
      height: rects.videoRect.height,
      fontSize: Math.max(
        rects.videoRect.height * BASE_FONT_RATIO * shrinkRatio,
        phonePlayer?.minFontSize ?? 0,
      ),
    })
  })

  const startDrag = useEffectEvent((y: number) => {
    isDraggingRef.current = true
    setIsDragging(true)
    startYRef.current = y
    dragOriginRef.current = { ...position }
    // The box may sit higher than the position saved: the drag starts from where it is seen.
    startPositionRef.current = getSeenPosition()
    dragStartSeenRef.current = getSeenPosition()
  })

  const onPointerDown = useEffectEvent((e: PointerEvent) => {
    if (e.button !== 0) return
    handleRef.current?.setPointerCapture(e.pointerId)
    startDrag(e.clientY)
    e.preventDefault()
    e.stopPropagation()
  })

  const moveDrag = useEffectEvent((y: number) => {
    if (!isDraggingRef.current) return

    const rects = getRects(containerRef)
    if (!rects) return

    const { videoRect, containerRect } = rects
    const videoHeight = videoRect.height

    // Calculate deltaY relative to video container height
    const deltaY = y - startYRef.current
    const deltaPercent = (deltaY / videoHeight) * 100

    // Calculate new position based on current anchor
    const isBottomAnchor = startPositionRef.current.anchor === "bottom"
    let newPercent = isBottomAnchor
      ? startPositionRef.current.percent - deltaPercent
      : startPositionRef.current.percent + deltaPercent

    const reservedHeight =
      liftsByControls && startPositionRef.current.anchor === "bottom" ? controlsHeight : 0
    const maxPercent = ((videoHeight - containerRect.height - reservedHeight) / videoHeight) * 100
    const minPercent = keepStill && isBottomAnchor ? getKeepStillMinPercent(videoHeight) : 0
    newPercent = Math.max(minPercent, Math.min(maxPercent, newPercent))

    // Check if we need to switch anchor (crossed midline)
    const newAnchorPosition = calculateAnchorPosition({
      videoRect,
      containerRect,
      controlsVisible: liftsByControls,
      controlsHeight,
    })

    // If the anchor changed, restart the drag from here in the new anchor
    if (newAnchorPosition.anchor !== startPositionRef.current.anchor) {
      startPositionRef.current = newAnchorPosition
      startYRef.current = y
      setPosition(newAnchorPosition)
      return
    }

    setPosition({ ...startPositionRef.current, percent: newPercent })
  })

  const onPointerMove = useEffectEvent((e: PointerEvent) => moveDrag(e.clientY))

  const endDrag = useEffectEvent(() => {
    if (!isDraggingRef.current) return
    isDraggingRef.current = false
    setIsDragging(false)

    // A drag that leaves the box where it was seen keeps the position the reader saved. That may
    // be below where the box shows, and a push down against the lowest spot, or a twitch, would
    // otherwise save that spot in its place, which outlives the switch and the controls.
    const seen = getSeenPosition()
    const start = dragStartSeenRef.current
    const moved =
      seen.anchor !== start.anchor || Math.abs(seen.percent - start.percent) >= SAME_PLACE_PERCENT
    if (!moved) {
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
    handle.addEventListener("pointerup", endDrag)
    handle.addEventListener("lostpointercapture", endDrag)
    const stopHoldToDrag = phonePlayer
      ? holdToDrag(container, { onStart: startDrag, onMove: moveDrag, onEnd: endDrag })
      : undefined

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
      handle.removeEventListener("pointerup", endDrag)
      handle.removeEventListener("lostpointercapture", endDrag)
      stopHoldToDrag?.()
      resizeObserver.disconnect()
    }
  })

  useEffect(() => {
    return setupListeners()
  }, [])

  const positionStyle: SubtitlePositionStyle =
    position.anchor === "top"
      ? { top: `${position.percent}%`, bottom: "unset" }
      : {
          bottom: `${getSeenPosition().percent + (liftsByControls ? controlsPercent : 0)}%`,
          top: "unset",
        }

  return {
    refs: { window: windowRef, container: containerRef, handle: handleRef },
    windowStyle,
    positionStyle,
    isDragging,
  }
}
