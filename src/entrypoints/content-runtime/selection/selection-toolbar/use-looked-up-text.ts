import type { SelectionSnapshot } from "../utils"
import type { LookedUpText } from "@/components/ui/selection-popover/keep-above-window"
import { use, useCallback, useEffect, useState } from "react"
import { PageHighlight } from "@/utils/page-highlight"
import { ShadowWrapperContext } from "@/utils/react-shadow-host/create-shadow-host"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { clearPageSelection } from "../clear-page-selection"
import { toLiveRange } from "../utils"
import { trackTextBoxSelection } from "./text-box-bounds"

function measureRange(range: Range): ReturnType<LookedUpText["measure"]> {
  const rects = [...range.getClientRects()].filter((rect) => rect.height > 0)
  const first = rects[0]
  const last = rects.at(-1)
  return first && last ? { top: first.top, bottom: last.bottom } : null
}

/**
 * The selection a window is open for, on a phone. The page's own selection has to go, or the
 * system would draw its handles and menu over the window. Its text is painted instead for as long as
 * the window is open, unless it is in a text box, and `lookedUpText` is where it is.
 *
 * `kind` keeps the two kinds of window apart: as one takes over from the other, the new text is
 * painted before the old window closes and takes its own away.
 */
export function useLookedUpText(kind: "action" | "translation", isOpen: boolean) {
  const shadowWrapper = use(ShadowWrapperContext)
  const [highlight] = useState(
    () =>
      new PageHighlight(
        `read-frog-looked-up-${kind}`,
        "color-mix(in srgb, Highlight 40%, transparent)",
      ),
  )
  const [lookedUpText, setLookedUpText] = useState<LookedUpText | null>(null)

  /** As the window opens, or takes the next selection. */
  const takeSelection = useCallback(
    (selection: SelectionSnapshot | undefined) => {
      if (!isPhoneOrTabletBrowser()) return
      let range: Range | null = null
      try {
        if (selection?.ranges[0]) range = toLiveRange(selection.ranges[0])
      } catch {
        // Its text has left the page since.
      }
      const textBox = selection?.textControl?.element
      if (textBox?.isConnected) {
        const container = shadowWrapper ?? document.body
        setLookedUpText({ node: textBox, measure: trackTextBoxSelection(textBox, container) })
      } else {
        const text = range
        setLookedUpText(text && { node: text.startContainer, measure: () => measureRange(text) })
      }
      clearPageSelection()
      if (range) highlight.paint(range)
      else highlight.clear()
    },
    [highlight, shadowWrapper],
  )

  useEffect(() => {
    if (!isOpen) return undefined
    return () => {
      highlight.clear()
      setLookedUpText(null)
    }
  }, [highlight, isOpen])

  return { takeSelection, lookedUpText }
}
