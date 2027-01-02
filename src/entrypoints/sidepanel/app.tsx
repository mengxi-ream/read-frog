import type { HotkeyChord } from "@tanstack/hotkeys"
import type { SidePanelTool, SidePanelToolId } from "./tools"
import type { SidePanelToolOpenVia } from "@/types/analytics"
import type { Config } from "@/types/config/config"
import type { SidePanelShortcutId } from "@/utils/constants/side-panel-shortcuts"
import { HotkeyManager } from "@tanstack/hotkeys"
import { useAtomValue } from "jotai"
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react"
import { useReviewDue } from "@/hooks/use-review-due-count"
import { trackSidePanelEvent } from "@/utils/analytics"
import { configAtom } from "@/utils/atoms/config"
import { getSidePanelShortcuts } from "@/utils/constants/side-panel-shortcuts"
import { i18n } from "@/utils/i18n"
import { isShortcutEmpty, isValidShortcut } from "@/utils/shortcut"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { cn } from "@/utils/styles/utils"
import { ChatTool } from "./chat/chat-tool"
import { NarrowNotice } from "./components/narrow-notice"
import { SidePanelRail } from "./components/rail"
import { usePanelHost } from "./host/context"
import { usePanelReady, usePanelSide, usePanelTarget, useRequestedTool } from "./host/hooks"
import { REVIEW_REFETCH_INTERVAL_MS, ReviewTool } from "./review/review-tool"
import { PanelSelection } from "./selection/panel-selection"
import { DEFAULT_SIDE_PANEL_TOOL_ID, getSidePanelTools, SIDE_PANEL_TOOLS } from "./tools"
import { TranslateTool } from "./translate/translate-tool"

// Below 320 px the tools give way to a note. The browser decides how narrow its own panel gets,
// so this is the minimum the panel can set.
const NARROW_PANEL_QUERY = "(width < 320px)"

/**
 * Whether the panel is narrower than its tools are built for. Also on `resize`: a media query
 * in an iframe's page doesn't always say it changed as the frame's width does. Never on a phone:
 * the panel is as wide as the screen there, with nothing to widen.
 */
function useIsNarrowPanel() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia?.(NARROW_PANEL_QUERY)
      query?.addEventListener("change", onChange)
      window.addEventListener("resize", onChange)
      return () => {
        query?.removeEventListener("change", onChange)
        window.removeEventListener("resize", onChange)
      }
    },
    () => !isPhoneOrTabletBrowser() && (window.matchMedia?.(NARROW_PANEL_QUERY).matches ?? false),
  )
}

/**
 * The side panel's keys while the panel has the focus, where the page doesn't hear them: one
 * closes the panel, the other shows Translate.
 */
function usePanelShortcutKeys(config: Config, run: Record<SidePanelShortcutId, () => void>) {
  const { panel, translate } = getSidePanelShortcuts(config.sidePanel)
  const runPanelKey = useEffectEvent(run.panel)
  const runTranslateKey = useEffectEvent(run.translate)

  useEffect(() => {
    const keys: Array<[string, () => void]> = [
      [panel, runPanelKey],
      [translate, runTranslateKey],
    ]
    const registrations = keys
      .filter(([shortcut]) => !isShortcutEmpty(shortcut) && isValidShortcut(shortcut))
      .map(([shortcut, handle]) =>
        HotkeyManager.getInstance().register(shortcut as HotkeyChord, () => handle(), {
          ignoreInputs: true,
          preventDefault: true,
          stopPropagation: true,
        }),
      )
    return () => {
      for (const registration of registrations) registration.unregister()
    }
  }, [panel, translate])
}

export function SidePanelApp() {
  const host = usePanelHost()
  const config = useAtomValue(configAtom)
  const tools = getSidePanelTools(config)
  const [toolId, setToolId] = useState(DEFAULT_SIDE_PANEL_TOOL_ID)
  const activeTool: SidePanelTool =
    tools.find((tool) => tool.id === toolId) ?? tools[0] ?? SIDE_PANEL_TOOLS[0]
  const hasTranslate = tools.some((tool) => tool.id === "translate")
  const target = usePanelTarget()
  // Review's cards due, for its badge on the rail. Signed out, loading or when the first load
  // fails, there is none; a refresh that fails keeps the last count.
  const due = useReviewDue({ refetchInterval: REVIEW_REFETCH_INTERVAL_MS })
  const dueBadge =
    due.status === "ready" && due.count > 0
      ? {
          count: due.count,
          label: i18n.t(
            due.count === 1
              ? "sidePanel.chat.reviewSummary.dueOne"
              : "sidePanel.chat.reviewSummary.dueOther",
            [due.count],
          ),
        }
      : undefined

  const openTool = (id: SidePanelToolId, via: SidePanelToolOpenVia) => {
    // The tool shown, or one simple mode took off the rail (its shortcut still asks for it).
    if (id === activeTool.id || !tools.some((tool) => tool.id === id)) return
    setToolId(id)
    void trackSidePanelEvent({
      event: "side_panel_tool_opened",
      properties: {
        tool: id,
        via,
        ...(id === "review" && due.status === "ready" ? { due_count: due.count } : {}),
      },
    })
  }
  useRequestedTool(target, (request) => openTool(request.tool, request.via))
  usePanelShortcutKeys(config, {
    panel: host.close,
    translate: () => openTool("translate", "shortcut"),
  })
  const side = usePanelSide()
  const isPhone = isPhoneOrTabletBrowser()
  const narrow = useIsNarrowPanel()
  usePanelReady(target)
  // The panel in a page has its own close button; the browser draws one on its own panel.
  const close = host.kind === "page" ? host.close : undefined

  return (
    <div className="flex h-screen bg-background text-foreground">
      {/* Too narrow, the tools give way to a note, and Translate stops following the page:
          out of sight, every service would still translate each selection. */}
      {narrow && <NarrowNotice onClose={close} />}
      <div
        className={cn(
          "flex min-w-0 flex-1",
          narrow && "hidden",
          side === "left" && "flex-row-reverse",
          isPhone && "flex-col-reverse",
        )}
      >
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Translate stays mounted under another tool, while simple mode turns it off and
              while the panel is too narrow: mounted afresh, its cards would send the last text
              to every service again. Chat stays mounted too, to keep its place. */}
          <TranslateTool
            target={target}
            shown={!narrow && hasTranslate && activeTool.id === "translate"}
          />
          <ChatTool target={target} shown={!narrow && activeTool.id === "chat"} />
          {!narrow && activeTool.id === "review" && <ReviewTool />}
        </main>
        <SidePanelRail
          tools={tools}
          activeToolId={activeTool.id}
          onToolChange={(id) => openTool(id, "rail")}
          side={side}
          bar={isPhone}
          badges={dueBadge ? { review: dueBadge } : undefined}
          onClose={close}
        />
      </div>
      <PanelSelection target={target} />
    </div>
  )
}
