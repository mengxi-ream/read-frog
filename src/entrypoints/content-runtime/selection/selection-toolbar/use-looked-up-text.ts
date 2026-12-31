import type { SelectionRangeSnapshot } from "../utils"
import { useCallback, useEffect, useRef, useState } from "react"
import { opensFromBottom } from "@/components/ui/selection-popover/use-selection-popover-layout"
import { PageHighlight } from "@/utils/page-highlight"
import { clearPageSelection } from "../clear-page-selection"
import { toLiveRange } from "../utils"

/**
 * The selection a window is open for, on a phone. The page's own selection has to go, or the
 * system would draw its handles and menu over the window: its text is painted instead, for as long
 * as the window is open, and `readRange` says where it is.
 *
 * `kind` keeps the two kinds of window apart: as one takes over from the other, the new text is
 * painted before the old window closes and takes its own away.
 */
export function useLookedUpText(kind: "action" | "translation", isOpen: boolean) {
  const [highlight] = useState(
    () =>
      new PageHighlight(
        `read-frog-looked-up-${kind}`,
        "color-mix(in srgb, Highlight 40%, transparent)",
      ),
  )
  const rangeRef = useRef<Range | null>(null)

  /** As the window opens, or takes the next selection. */
  const takeSelection = useCallback(
    (ranges: SelectionRangeSnapshot[]) => {
      if (!opensFromBottom()) return
      try {
        rangeRef.current = ranges[0] ? toLiveRange(ranges[0]) : null
      } catch {
        // Its text has left the page since.
        rangeRef.current = null
      }
      clearPageSelection()
      if (rangeRef.current) highlight.paint(rangeRef.current)
      else highlight.clear()
    },
    [highlight],
  )

  useEffect(() => {
    if (!isOpen) return undefined
    return () => {
      highlight.clear()
      rangeRef.current = null
    }
  }, [highlight, isOpen])

  const readRange = useCallback(() => rangeRef.current, [])
  return { takeSelection, readRange }
}
