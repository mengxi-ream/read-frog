import type { SelectionToolbarItem } from "@/utils/selection-toolbar-items"
import { IconDotsVertical, IconVolume, IconX } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { useLayoutEffect, useRef, useState } from "react"
import { Icon } from "@/components/icon"
import { TranslateIcon } from "@/components/icons/translate-icon"
import { configAtom } from "@/utils/atoms/config"
import { isFeatureOn } from "@/utils/features"
import { i18n } from "@/utils/i18n"
import { ANNOTATION_ICON } from "@/utils/iconify/bundled-icons"
import {
  getSelectionToolbarItems,
  hasSelectionToolbarMoreMenu,
} from "@/utils/selection-toolbar-items"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import {
  PREVIEW_SELECTION_CLASS_NAME,
  PreviewBackdrop,
  PreviewBrowserWindow,
  PreviewPointer,
  PreviewStage,
  PreviewTextLines,
} from "../../components/feature-preview"
import { getPreviewReading } from "../../components/preview-passage"

// The toolbar's own classes (content-runtime/selection/selection-toolbar), less the interaction states.
const BUTTON_CLASS_NAME = "relative flex h-7 shrink-0 items-center justify-center px-2"
const SEPARATOR_CLASS_NAME = "w-px shrink-0 self-stretch bg-border"

/** How far from the page's sides the toolbar stays when it has to move to fit. */
const PAGE_MARGIN = 12

function PinnedItemIcon({ item }: { item: SelectionToolbarItem }) {
  if (item.kind === "action") {
    return <Icon icon={item.action.icon} className="size-4.5" />
  }
  return item.id === "translate" ? (
    <TranslateIcon className="size-4.5" />
  ) : (
    <IconVolume className="size-4.5" />
  )
}

/**
 * The toolbar as the settings make it — the annotation button, the pinned items in their order,
 * and the "more" menu when it has rows, at the chosen opacity — over a selection on a web page,
 * with the pointer on it so its close button shows. A phone has neither: its "more" menu, always
 * there, hides the toolbar.
 */
export function SelectionToolbarPreview() {
  const config = useAtomValue(configAtom)
  const { selectionToolbar } = config
  const pinnedItems = getSelectionToolbarItems(config).filter((item) => item.shown && item.pinned)
  const isPhone = isPhoneOrTabletBrowser()
  const hasMoreMenu = isPhone || hasSelectionToolbarMoreMenu(config)
  const pageRef = useRef<HTMLDivElement>(null)
  const toolbarRef = useRef<HTMLSpanElement>(null)
  const closeRef = useRef<HTMLSpanElement>(null)
  const [shift, setShift] = useState(0)
  const { passage } = getPreviewReading()
  const [firstLine, selectionLine, ...restLines] = passage.lines
  const selectionAt = selectionLine.indexOf(passage.selection)

  // Centred over the selection, which can sit near the page's right edge, the toolbar runs out of the
  // page as pinned items widen it. Like the real toolbar, which keeps inside the viewport, it moves
  // back in: again whenever its width changes, and once the font is in, since where the selection
  // falls depends on it. The shift is in the page's own pixels, which the zoom steps don't change.
  useLayoutEffect(() => {
    const page = pageRef.current
    const toolbar = toolbarRef.current
    const selection = toolbar?.parentElement
    if (!page?.offsetWidth || !toolbar || !selection) return undefined

    let active = true
    const fit = () => {
      if (!active) return
      const pageBox = page.getBoundingClientRect()
      const scale = pageBox.width / page.offsetWidth
      const toolbarBox = toolbar.getBoundingClientRect()
      const selectionBox = selection.getBoundingClientRect()
      const width = toolbarBox.width / scale
      // The close button sticks out past the toolbar's top right corner.
      const closeRight = closeRef.current?.getBoundingClientRect().right ?? 0
      const overhang = Math.max(0, closeRight - toolbarBox.right) / scale
      const centredLeft =
        (selectionBox.left + selectionBox.width / 2 - pageBox.left) / scale - width / 2
      const maxLeft = Math.max(PAGE_MARGIN, page.offsetWidth - PAGE_MARGIN - width - overhang)
      setShift(centredLeft - Math.min(Math.max(centredLeft, PAGE_MARGIN), maxLeft))
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(toolbar)
    void document.fonts.ready.then(fit)
    return () => {
      active = false
      observer.disconnect()
    }
  }, [])

  return (
    <PreviewBackdrop role="img" aria-label={i18n.t("options.selectionToolbar.demoImageAlt")}>
      <PreviewStage>
        <PreviewBrowserWindow className="inset-x-[90px] top-[38px]">
          <div ref={pageRef} className="px-8 pt-[22px]" lang={passage.lang}>
            <div className="mb-3 text-xl font-semibold tracking-[-0.01em] text-neutral-950 dark:text-neutral-100">
              {passage.title}
            </div>
            <div className="text-[15px] leading-[26px] whitespace-nowrap">
              <div>{firstLine}</div>
              <div>
                {selectionLine.slice(0, selectionAt)}
                <span className={PREVIEW_SELECTION_CLASS_NAME}>
                  {passage.selection}
                  <span
                    ref={toolbarRef}
                    className="absolute bottom-[calc(100%+7px)] left-1/2 -translate-x-1/2"
                    style={{ marginLeft: -shift }}
                  >
                    <span
                      className="relative block [zoom:1.2] text-foreground"
                      style={{ opacity: selectionToolbar.opacity / 100 }}
                    >
                      <span className="absolute inset-0 rounded-lg border border-border/50 bg-popover shadow-md" />
                      <span className="relative flex items-center">
                        {isFeatureOn(config, "selectionToolbar.annotation") && (
                          <>
                            <span className={BUTTON_CLASS_NAME}>
                              <Icon icon={ANNOTATION_ICON} className="size-4.5" />
                            </span>
                            {/* Only with something after it, as in the toolbar. */}
                            {(pinnedItems.length > 0 || hasMoreMenu) && (
                              <span className={SEPARATOR_CLASS_NAME} />
                            )}
                          </>
                        )}
                        {/* `clip` rather than `hidden`: it clips the row at the toolbar's width
                            without clipping the pointer that hangs below it. 360px where the real
                            row scrolls past 420px, so the widest toolbar still fits the page. */}
                        <span className="flex max-w-90 items-center overflow-x-clip">
                          {pinnedItems.map((item, index) => (
                            <span key={item.id} className={BUTTON_CLASS_NAME}>
                              <PinnedItemIcon item={item} />
                              {index === 0 && !isPhone && (
                                <PreviewPointer className="top-3.5 left-3" />
                              )}
                            </span>
                          ))}
                        </span>
                        {pinnedItems.length > 0 && hasMoreMenu && (
                          <span className={SEPARATOR_CLASS_NAME} />
                        )}
                        {hasMoreMenu && (
                          <span className="flex h-7 shrink-0 items-center justify-center px-1">
                            <IconDotsVertical className="size-4" />
                          </span>
                        )}
                      </span>
                      {!isPhone && (
                        <span
                          ref={closeRef}
                          className="absolute -top-1 -right-1 rounded-full border border-border bg-neutral-100 dark:bg-neutral-900"
                        >
                          <IconX className="h-3 w-3 text-neutral-400 dark:text-neutral-600" />
                        </span>
                      )}
                    </span>
                  </span>
                </span>
                {selectionLine.slice(selectionAt + passage.selection.length)}
              </div>
              {restLines.map((line) => (
                <div key={line}>{line}</div>
              ))}
            </div>
            <PreviewTextLines widths={[94, 88, 70]} className="pt-[18px]" />
          </div>
        </PreviewBrowserWindow>
      </PreviewStage>
    </PreviewBackdrop>
  )
}
