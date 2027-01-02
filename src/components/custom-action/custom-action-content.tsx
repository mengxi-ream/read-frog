import type { LanguageTag } from "@read-frog/definitions"
import type { LayoutStatus } from "@read-frog/layout-engine/contract"
import type { LayoutCallsOptions } from "@read-frog/layout-engine/dom"
import type { ReactNode } from "react"
import type { SourceTextEdit } from "@/components/ui/selection-popover/source-text-edit"
import type { SurfaceByFeature } from "@/types/analytics"
import type { ThinkingSnapshot } from "@/types/background-stream"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { IconAlertTriangle } from "@tabler/icons-react"
import { use, useMemo, useState } from "react"
import { CustomActionLayoutView } from "@/components/layout-host/custom-action-layout-view"
import { ThemeContext } from "@/components/providers/theme-provider"
import { Thinking } from "@/components/thinking"
import { EditableSelectionSource } from "@/components/ui/selection-popover/source-text-edit"
import { i18n } from "@/utils/i18n"
import { resolveActionLayout } from "@/utils/layout-host/resolve"

interface CustomActionContentProps {
  action: SelectionToolbarCustomAction | null
  status: LayoutStatus
  // What the run used: its selection prompt token (ctx.selection) and target
  // language (ctx.targetLanguage, and the language of the card's own words).
  selection: string
  targetCode: LanguageTag
  /** The selected text, as shown and as the reader may fix it. */
  sourceEdit: SourceTextEdit
  value: Record<string, unknown> | null
  thinking: ThinkingSnapshot | null
  speakSurface: SurfaceByFeature["text_to_speech"]
  /** False where the host shows the text the action ran on itself, above several cards. */
  showSource?: boolean
  /** False where several cards of one word show at once, which would all read it aloud. */
  autoplay?: boolean
  /** Shown in the card's place while the reader edits what will be saved. */
  noteEditor?: ReactNode
  /** Runs the functions the action's layout calls. */
  calls?: LayoutCallsOptions
}

export function CustomActionContent({
  action,
  status,
  selection,
  targetCode,
  sourceEdit,
  value,
  thinking,
  speakSurface,
  noteEditor,
  calls,
  showSource = true,
  autoplay = true,
}: CustomActionContentProps) {
  // The selection content script always renders inside ThemeProvider; the
  // light fallback only covers harnesses that mount the popover without it.
  const theme = use(ThemeContext)?.theme ?? "light"
  const layoutSource = useMemo(() => (action ? resolveActionLayout(action) : null), [action])
  // A precheck error (no value and nothing streaming) shows only the alert,
  // not a layout full of empty fields.
  const showLayout =
    action !== null && layoutSource !== null && (value !== null || status === "streaming")
  // The result on screen is a fallback (the default layout or the plain field
  // list), not how the action looks. Without a note readers take it for the
  // action's design; why it fell back is shown in the options preview.
  const [layoutFellBack, setLayoutFellBack] = useState(false)

  return (
    <div className="p-4">
      {showSource && (
        <EditableSelectionSource edit={sourceEdit} emptyPlaceholder="—" separatorClassName="mb-4" />
      )}

      <div className="space-y-4">
        <div className="space-y-2">
          {thinking && <Thinking status={thinking.status} content={thinking.text} />}
          {noteEditor}
          {showLayout && (
            // Hidden rather than unmounted under the editor: mounted anew, the
            // card would read its word aloud again (`autoplay`).
            <div hidden={noteEditor ? true : undefined}>
              <CustomActionLayoutView
                source={layoutSource}
                outputSchema={action.outputSchema}
                value={value}
                selection={selection}
                targetCode={targetCode}
                status={status}
                theme={theme}
                speakSurface={speakSurface}
                autoplay={autoplay}
                calls={calls}
                onRenderInfo={(info) => setLayoutFellBack(info.fellBack)}
              />
            </div>
          )}
          {!noteEditor && showLayout && layoutFellBack && (
            <p
              role="status"
              className="flex items-start gap-1.5 text-xs text-muted-foreground"
              data-slot="custom-action-layout-fallback-note"
            >
              <IconAlertTriangle className="mt-px size-3.5 shrink-0" />
              <span className="min-w-0 break-words">
                {i18n.t("action.customActionLayoutFallback")}
              </span>
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
