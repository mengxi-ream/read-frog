import type { NoteOriginInput } from "@read-frog/definitions"
import type { PrimitiveAtom } from "jotai"
import type { ReactNode } from "react"
import type { CustomActionRequest } from "./atoms"
import type { SaveToNotebaseOutcome } from "./use-save-to-notebase"
import type { SurfaceByFeature } from "@/types/analytics"
import type { NoteEdits } from "@/utils/notebase/note-edit"
import type { ProviderSelectorOption } from "@/utils/providers/provider-display"
import { useAtom, useAtomValue, useSetAtom } from "jotai"
import { createContext, use, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Icon } from "@/components/icon"
import { useBuiltInAiModels } from "@/components/llm-providers/use-built-in-ai-models"
import { useHostedAiProviderOptions } from "@/components/llm-providers/use-hosted-ai-provider-options"
import { ReadAloudSourceContext } from "@/components/read-aloud-language/use-read-aloud-selection"
import { SelectionPopover } from "@/components/ui/selection-popover"
import { SelectionToolbarErrorAlert } from "@/components/ui/selection-popover/selection-toolbar-error-alert"
import {
  SelectionToolbarFooterContent,
  SelectionToolbarProviderSelect,
} from "@/components/ui/selection-popover/selection-toolbar-footer-content"
import { SelectionToolbarTitleContent } from "@/components/ui/selection-popover/selection-toolbar-title-content"
import {
  EDITED_SOURCE_REGENERATE_CLASS_NAME,
  useSourceTextEdit,
} from "@/components/ui/selection-popover/source-text-edit"
import { ANALYTICS_FEATURE, ANALYTICS_SURFACE } from "@/types/analytics"
import { createFeatureUsageContext, trackFeatureUsed } from "@/utils/analytics"
import { classifyResolvedProvider } from "@/utils/analytics-provider"
import { configFieldsAtomMap, writeConfigAtom } from "@/utils/atoms/config"
import { configSyncLockedAtom, isLockedAction } from "@/utils/config-sync/locked"
import { getSourceDocumentTitle } from "@/utils/content/document-title"
import { buildCustomActionExecutionPlan } from "@/utils/custom-action-execution"
import { findSelectionToolbarAction, patchSelectionToolbarAction } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import {
  applyNoteEdits,
  getEditableNoteFields,
  getSavedNoteFields,
} from "@/utils/notebase/note-edit"
import {
  getSelectableProvidersForCapability,
  resolveProviderRefForCapability,
} from "@/utils/providers/provider-registry"
import { customActionRequestAtom } from "./atoms"
import { CustomActionContent } from "./custom-action-content"
import { CustomActionToolButton } from "./custom-action-tool-button"
import { useLayoutCalls } from "./layout-calls/use-layout-calls"
import { EditNoteButton, NoteFieldsEditor } from "./note-fields-editor"
import { SaveNoteButton } from "./save-note-button"
import {
  useCustomActionExecution,
  useCustomActionWebPageContext,
} from "./use-custom-action-execution"
import { useNoteEdits } from "./use-note-edits"

// The shared action card, in parts each host puts together:
//
//   <CustomActionPanel.Root>
//     <CustomActionPanel.Header />
//     <CustomActionPanel.Body />
//     <ReviewDueTab source="…" />
//     <CustomActionPanel.Footer>
//       <CustomActionPanel.ProviderSelect />
//     </CustomActionPanel.Footer>
//   </CustomActionPanel.Root>
//
// Root runs the action of `customActionRequestAtom` (or the atom it is given)
// and renders nothing without a request. The footer's left side is the host's: the selection toolbar and
// subtitle words put the provider picker there. Outside a popover, Content takes Header and
// Body's place.

// Where a card counts its speech and Notebase saves: on video subtitles, in the translation
// hub or the side panel, or by text on a page, however the card was opened.
const CARD_SURFACES: Partial<
  Record<
    CustomActionRequest["surface"],
    SurfaceByFeature["note_save"] & SurfaceByFeature["text_to_speech"]
  >
> = {
  [ANALYTICS_SURFACE.VIDEO_SUBTITLES]: ANALYTICS_SURFACE.VIDEO_SUBTITLES,
  [ANALYTICS_SURFACE.TRANSLATION_HUB]: ANALYTICS_SURFACE.TRANSLATION_HUB,
  [ANALYTICS_SURFACE.SIDE_PANEL]: ANALYTICS_SURFACE.SIDE_PANEL,
}

function useCustomActionPanelState(
  requestAtom: PrimitiveAtom<CustomActionRequest | null>,
  providerIdOverride: string | undefined,
) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const [request, setRequest] = useAtom(requestAtom)
  const configLanguage = useAtomValue(configFieldsAtomMap.language)
  const requestTargetCode = request?.targetCode
  const language = useMemo(
    () =>
      requestTargetCode ? { ...configLanguage, targetCode: requestTargetCode } : configLanguage,
    [configLanguage, requestTargetCode],
  )
  const selectionToolbarConfig = useAtomValue(configFieldsAtomMap.selectionToolbar)
  const providersConfig = useAtomValue(configFieldsAtomMap.providersConfig)
  const setConfig = useSetAtom(writeConfigAtom)
  const lockedRecords = useAtomValue(configSyncLockedAtom)
  const trackedFailureKeyRef = useRef<string | null>(null)
  // The footer's own reading of where a note comes from, when its host gave
  // one: a save from the card's layout takes the same.
  const noteOriginRef = useRef<(() => NoteOriginInput | null) | null>(null)
  const open = request !== null
  const actionId = request?.actionId ?? null
  const cleanSelection = request?.cleanSelection ?? ""

  const actionInUse = useMemo(() => {
    const found = actionId && findSelectionToolbarAction(selectionToolbarConfig, actionId)
    return found && found.enabled !== false ? found : null
  }, [actionId, selectionToolbarConfig])
  // The action as this card had it last, for when it is turned off or gone while the card is open:
  // Chat's Save to toolbar turns off one of Read Frog's own, and its Undo deletes the user's copy.
  // The answer on the card stays then, where an error would take its place.
  const sessionKey = request?.sessionKey
  const [kept, setKept] = useState({ action: actionInUse, sessionKey })
  if (actionInUse && (kept.action !== actionInUse || kept.sessionKey !== sessionKey)) {
    setKept({ action: actionInUse, sessionKey })
  }
  const action =
    actionInUse ??
    (kept.sessionKey === sessionKey && kept.action?.id === actionId ? kept.action : null)
  const { models: builtInAiModels } = useBuiltInAiModels()
  const provider = useMemo(
    () =>
      action &&
      resolveProviderRefForCapability(
        "customAction",
        providersConfig,
        providerIdOverride ?? action.providerId,
        builtInAiModels,
      ),
    [action, providersConfig, builtInAiModels, providerIdOverride],
  )
  const providers = useMemo(
    () =>
      getSelectableProvidersForCapability(
        "customAction",
        providersConfig,
        builtInAiModels,
        action ? [action.providerId] : [],
      ),
    [providersConfig, builtInAiModels, action],
  )

  const webPageContext = useCustomActionWebPageContext(
    open,
    request?.sessionKey ?? 0,
    request?.page,
  )
  const needsUpdate = !!action && isLockedAction(lockedRecords, action.id)
  const { executionContext, error: precheckError } = useMemo(
    () =>
      buildCustomActionExecutionPlan(
        { language, action, provider, needsUpdate },
        cleanSelection,
        request?.contextText ?? "",
        webPageContext,
      ),
    [action, cleanSelection, language, provider, needsUpdate, request?.contextText, webPageContext],
  )
  const execution = useCustomActionExecution({
    bodyRef,
    analyticsSurface: request?.surface ?? ANALYTICS_SURFACE.SELECTION_TOOLBAR,
    executionContext,
    open,
    popoverSessionKey: request?.sessionKey ?? 0,
    rerunNonce: request?.rerunNonce ?? 0,
  })

  useEffect(() => {
    if (!request || !precheckError) {
      return
    }

    const failureKey = JSON.stringify({
      actionId: request.actionId,
      description: precheckError.description,
      sessionKey: request.sessionKey,
      surface: request.surface,
    })
    if (trackedFailureKeyRef.current === failureKey) {
      return
    }
    trackedFailureKeyRef.current = failureKey

    void trackFeatureUsed({
      ...createFeatureUsageContext(ANALYTICS_FEATURE.CUSTOM_AI_ACTION, request.surface),
      action_id: request.actionId,
      ...(action ? { action_name: action.name } : {}),
      ...classifyResolvedProvider(provider),
      outcome: "failure",
      failure_reason: "precheck",
    })
  }, [action, precheckError, provider, request])

  const error = execution.error ?? precheckError
  const isRunning = webPageContext === undefined || (executionContext ? execution.isRunning : false)
  const result = executionContext ? execution.result : null
  // Only a finished answer is saved, so only it can be edited first.
  const finishedResult = !isRunning && !error ? result : null
  const noteEdits = useNoteEdits(finishedResult)
  const savedFields = useMemo(() => (action ? getSavedNoteFields(action) : []), [action])
  const editableFields = finishedResult ? getEditableNoteFields(savedFields) : []
  const editedNote = finishedResult
    ? applyNoteEdits(finishedResult, noteEdits.edits, editableFields)
    : null
  const invalidFieldNames = editedNote?.invalidFieldNames ?? []
  // While a save runs the editor is read-only: the save took the note as it
  // was when pressed, so later typing would show but not be saved.
  const [saving, setSaving] = useState(false)
  // The reader's fix of the selected text, for Regenerate to run on. The
  // request is what the answer was made from, so a new request (a regenerate
  // or a new selection) drops the fix.
  const sourceEdit = useSourceTextEdit(request?.selectionText ?? null, request)
  // The note editor closes with its edits kept, but for one Save cannot take
  // (text in a number field): closed, nothing would show why Save is off.
  const closeNoteEditor = () => {
    if (noteEdits.edits && invalidFieldNames.length > 0) {
      noteEdits.setEdits(
        Object.fromEntries(
          Object.entries(noteEdits.edits).filter(([name]) => !invalidFieldNames.includes(name)),
        ),
      )
    }
    noteEdits.setOpen(false)
  }
  // One editor at a time: Enter finishes the one in use. The text editor
  // closes as if cancelled.
  const setSourceEditing = (editing: boolean) => {
    if (editing) closeNoteEditor()
    sourceEdit.setEditing(editing)
  }
  const setNoteEditorOpen = (isOpen: boolean) => {
    if (!isOpen) {
      closeNoteEditor()
      return
    }
    sourceEdit.setEditing(false)
    noteEdits.setOpen(true)
  }

  if (!request) {
    return null
  }

  return {
    request,
    action,
    needsUpdate,
    providerId: provider?.id ?? "",
    providers,
    bodyRef,
    targetCode: language.targetCode,
    result,
    thinking: executionContext ? execution.thinking : null,
    error,
    isRunning,
    status: isRunning ? ("streaming" as const) : error ? ("error" as const) : ("done" as const),
    sourceEdit: { ...sourceEdit, setEditing: setSourceEditing },
    noteEditor: {
      fields: editableFields,
      edits: noteEdits.edits,
      setEdits: noteEdits.setEdits,
      open: noteEdits.open,
      setOpen: setNoteEditorOpen,
      /**
       * Enter: back to the card, which shows the edits; saving is the Save
       * button's. An edit Save cannot take keeps the editor open, where its
       * field is marked.
       */
      done: () => {
        if (invalidFieldNames.length === 0) noteEdits.setOpen(false)
      },
      /** Puts back the edits the editor opened with, and closes it. */
      cancel: (editsWhenOpened: NoteEdits | undefined) => {
        noteEdits.setEdits(editsWhenOpened)
        noteEdits.setOpen(false)
      },
      saving,
      setSaving,
      /** The answer as it will be saved: with the reader's edits, once it is finished. */
      note: editedNote?.values ?? result,
      edited: editedNote?.edited ?? false,
      invalidFieldNames,
    },
    titleText: (webPageContext?.webTitle ?? getSourceDocumentTitle()) || null,
    noteOriginRef,
    cardSurface: CARD_SURFACES[request.surface] ?? ANALYTICS_SURFACE.SELECTION_TOOLBAR,
    changeProvider: (providerId: string) => {
      void setConfig({
        selectionToolbar: patchSelectionToolbarAction(selectionToolbarConfig, request.actionId, {
          providerId,
        }),
      })
    },
    regenerate: () =>
      setRequest({
        ...request,
        // Runs on the reader's fix, when there is one.
        ...(sourceEdit.next === null
          ? {}
          : { selectionText: sourceEdit.next, cleanSelection: sourceEdit.next }),
        rerunNonce: request.rerunNonce + 1,
      }),
  }
}

type CustomActionPanelState = NonNullable<ReturnType<typeof useCustomActionPanelState>>

const PanelContext = createContext<CustomActionPanelState | null>(null)

/** The running action's state, for parts a host adds to the card (inside Root). */
export function useCustomActionPanel(): CustomActionPanelState {
  const state = use(PanelContext)
  if (!state) {
    throw new Error("useCustomActionPanel must be used inside CustomActionPanel.Root")
  }
  return state
}

/**
 * `requestAtom`: where the request comes from, for a card beside the one every host shares.
 * `providerId`: the model the card runs on, in place of the action's own, for a card that
 * stands for one model next to others.
 */
function Root({
  children,
  requestAtom = customActionRequestAtom,
  providerId,
}: {
  children: ReactNode
  requestAtom?: PrimitiveAtom<CustomActionRequest | null>
  providerId?: string
}) {
  const state = useCustomActionPanelState(requestAtom, providerId)
  return state && <PanelContext value={state}>{children}</PanelContext>
}

function Header() {
  const { action } = useCustomActionPanel()
  return (
    <SelectionPopover.Header className="border-b">
      <SelectionToolbarTitleContent
        title={action?.name ?? "Custom Action"}
        icon={<Icon icon={action?.icon ?? "tabler:sparkles"} />}
      />
      <div className="flex items-center gap-1">
        <SelectionPopover.Pin />
        <SelectionPopover.Close />
      </div>
    </SelectionPopover.Header>
  )
}

function Answer({ inPopover }: { inPopover: boolean }) {
  const {
    action,
    cardSurface,
    error,
    noteEditor,
    noteOriginRef,
    request,
    result,
    sourceEdit,
    status,
    targetCode,
    thinking,
  } = useCustomActionPanel()
  const calls = useLayoutCalls({
    actionId: request.actionId,
    surface: cardSurface,
    getNoteOrigin: () => (noteOriginRef.current ? noteOriginRef.current() : request.noteOrigin),
  })
  return (
    <>
      <ReadAloudSourceContext value={request.readAloud}>
        <CustomActionContent
          action={action}
          status={status}
          selection={request.cleanSelection}
          targetCode={targetCode}
          sourceEdit={sourceEdit}
          // The card shows what Save will keep, edits and all.
          value={noteEditor.note}
          thinking={thinking}
          speakSurface={cardSurface}
          calls={calls}
          showSource={inPopover}
          autoplay={inPopover}
          noteEditor={
            noteEditor.open && result ? (
              <NoteFieldsEditor
                fields={noteEditor.fields}
                note={result}
                edits={noteEditor.edits}
                invalidFieldNames={noteEditor.invalidFieldNames}
                onEditsChange={noteEditor.setEdits}
                readOnly={noteEditor.saving}
                onDone={noteEditor.done}
                onCancel={noteEditor.cancel}
              />
            ) : null
          }
        />
      </ReadAloudSourceContext>
      <SelectionToolbarErrorAlert error={error} />
    </>
  )
}

function Body() {
  const { bodyRef, request } = useCustomActionPanel()
  return (
    <SelectionPopover.Body key={`${request.sessionKey}:${request.selectionText}`} ref={bodyRef}>
      <Answer inPopover />
    </SelectionPopover.Body>
  )
}

/**
 * The answer without the popover: for a card the host frames, one of several cards of one
 * text, which the host shows above them. Not read aloud by itself, as the cards would all
 * read at once.
 */
function Content() {
  const { request } = useCustomActionPanel()
  return (
    <div key={`${request.sessionKey}:${request.selectionText}`}>
      <Answer inPopover={false} />
    </div>
  )
}

/**
 * The footer: `children` on the left, the card's own buttons on the right.
 * With `followUp`, Ask follow-up takes the left in place of `children`.
 */
function Footer({
  children,
  followUp = false,
  getNoteOrigin,
  onSave,
}: {
  children?: ReactNode
  followUp?: boolean
  /**
   * Where a note saved from the card comes from, read when the save starts, in
   * place of the request's. The card on video subtitles reads the video here.
   */
  getNoteOrigin?: () => NoteOriginInput | null
  onSave?: (outcome: SaveToNotebaseOutcome) => void
}) {
  const {
    action,
    cardSurface,
    error,
    isRunning,
    noteEditor,
    noteOriginRef,
    providerId,
    providers,
    regenerate,
    request,
    sourceEdit,
    targetCode,
    titleText,
  } = useCustomActionPanel()
  useLayoutEffect(() => {
    noteOriginRef.current = getNoteOrigin ?? null
    return () => {
      noteOriginRef.current = null
    }
  }, [getNoteOrigin, noteOriginRef])
  return (
    <SelectionToolbarFooterContent
      start={children}
      followUp={
        followUp
          ? {
              pending: isRunning,
              sessionKey: `${request.sessionKey}:${request.selectionText}`,
              // Chat can change the action itself.
              placeholder: i18n.t("action.followUpActionPlaceholder"),
              getCard: () => ({
                source: { kind: "action", actionId: request.actionId },
                name: action?.name ?? "",
                ...(action?.icon && { icon: action.icon }),
                targetCode,
                selection: request.cleanSelection,
                paragraph: request.contextText,
                // As the card shows it: with the reader's edits.
                answer: !error && noteEditor.note ? noteEditor.note : null,
                ...(action && {
                  design: { outputSchema: action.outputSchema, layout: action.layout },
                }),
                provider: providers.find((provider) => provider.id === providerId)?.name ?? "",
              }),
            }
          : undefined
      }
      paragraphsText={request.contextText}
      titleText={titleText}
      onRegenerate={regenerate}
      regenerateClassName={
        sourceEdit.next === null ? undefined : EDITED_SOURCE_REGENERATE_CLASS_NAME
      }
    >
      {action && (
        <>
          {noteEditor.fields.length > 0 && (
            <EditNoteButton pressed={noteEditor.open} onPressedChange={noteEditor.setOpen} />
          )}
          <SaveNoteButton
            action={action}
            failed={!!error}
            isRunning={isRunning}
            result={noteEditor.note}
            edited={noteEditor.edited}
            invalid={noteEditor.invalidFieldNames.length > 0}
            onSavingChange={noteEditor.setSaving}
            surface={cardSurface}
            getNoteOrigin={getNoteOrigin ?? (() => request.noteOrigin)}
            onSave={(outcome) => {
              // Saved, or on its way through a sign-in or a new Notebase: the
              // editor's work is done. A failed save keeps it open to retry.
              if (outcome !== "failed") noteEditor.setOpen(false)
              onSave?.(outcome)
            }}
          />
          <CustomActionToolButton action={action} />
        </>
      )}
    </SelectionToolbarFooterContent>
  )
}

/**
 * Picks the action's provider. The hosted-status hook lives here, inside
 * SelectionPopover.Content, which stays unmounted until the popover first
 * opens — the selection app mounts on every page, and merely loading a page
 * must not fire hosted-AI session/status requests.
 */
function ProviderSelect() {
  const { changeProvider, needsUpdate, providerId, providers } = useCustomActionPanel()
  const options: ProviderSelectorOption[] = useHostedAiProviderOptions("customAction", providers)
  // Not for an action a newer build changed: this build does not change it
  // (`locked.ts`). No sync would note the change, and the update lands the
  // cloud's copy over it.
  if (needsUpdate) return null
  return (
    <SelectionToolbarProviderSelect
      providers={options}
      value={providerId}
      onChange={changeProvider}
    />
  )
}

export const CustomActionPanel = { Root, Header, Body, Content, Footer, ProviderSelect }
