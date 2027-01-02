import type { NoteOriginInput } from "@read-frog/definitions"
import type { LayoutCallsOptions } from "@read-frog/layout-engine/dom"
import type { LayoutCallDeps } from "./functions"
import type { SurfaceByFeature } from "@/types/analytics"
import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { useQuery } from "@tanstack/react-query"
import { useAtomValue, useStore } from "jotai"
import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { authClient } from "@/utils/auth/auth-client"
import { isBuiltInActionId } from "@/utils/constants/custom-action"
import { findSelectionToolbarAction } from "@/utils/custom-actions"
import { layoutQueries } from "@/utils/layout-calls/queries"
import { sendMessage } from "@/utils/message"
import { orpc, orpcClient } from "@/utils/orpc/client"
import { saveToNotebaseDialogAtom } from "../save-to-notebase-dialog-atom"
import { useSaveNote } from "../use-save-note"
import { createCustomActionFunctions, createLayoutCallRunner } from "./functions"
import { getLayoutCallLabel } from "./labels"
import { createPreviewFunctions } from "./preview"
import { createLayoutCallNotices } from "./toasts"

export interface UseLayoutCallsOptions {
  /** The action whose layout calls: the one a notice sends the reader to fix. */
  actionId: string
  surface: SurfaceByFeature["note_save"]
  /** Where a note saved now comes from. */
  getNoteOrigin: () => NoteOriginInput | null
  /**
   * For the options page's preview: the functions answer with sample data,
   * and neither read the reader's account nor save.
   */
  preview?: boolean
}

/**
 * The action a layout's `action.save` follows, by its id, when it can be
 * followed. One the reader turned off cannot. One of Read Frog's own can
 * though it is off: Chat's "Save to toolbar" turns it off for a copy with
 * another id (utils/chat/action-version-save.ts), and a layout that follows the
 * Dictionary names it still. It then saves as the Dictionary itself is set to,
 * whatever the reader set for the copy since.
 */
function findFollowedAction(
  selectionToolbar: Config["selectionToolbar"],
  id: string,
): SelectionToolbarCustomAction | null {
  const action = findSelectionToolbarAction(selectionToolbar, id)
  return action && (isBuiltInActionId(action.id) || action.enabled !== false) ? action : null
}

/**
 * Runs the functions a card's layout calls (CUSTOM_ACTION_FUNCTIONS), and
 * labels the triggers it leaves empty. The result is stable while nothing a
 * label shows changes, so a mount given it does not draw its triggers again
 * on every render.
 */
export function useLayoutCalls(options: UseLayoutCallsOptions): LayoutCallsOptions {
  const store = useStore()
  const { saveNotes } = useSaveNote()
  const { data: session } = authClient.useSession()
  const isSignedIn = !!session?.user
  const selectionToolbar = useAtomValue(configFieldsAtomMap.selectionToolbar)
  const ankiConnected = useAtomValue(configFieldsAtomMap.connectedApps).anki.connected

  // The reader's Notebases, for the name a trigger shows. Asked for only once
  // a layout names one: most cards name none, and every page has cards. Kept
  // per account, so another that signs in on this page, or nobody, is shown
  // none of the names (suffixing keeps `.key()` invalidation prefix-matching).
  const [namesNotebases, setNamesNotebases] = useState(false)
  const listInput = {}
  const { data: notebases } = useQuery(
    orpc.notebase.list.queryOptions({
      input: listInput,
      queryKey: [
        ...orpc.notebase.list.queryKey({ input: listInput }),
        session?.user?.id ?? "guest",
      ],
      enabled: namesNotebases && isSignedIn,
      staleTime: 60_000,
      meta: { suppressToast: true },
    }),
  )

  // What a call reads when it runs, which may be long after this render.
  const latest = useRef({ ...options, saveNotes })
  useLayoutEffect(() => {
    latest.current = { ...options, saveNotes }
  })

  const run = useMemo(() => {
    const findAction: LayoutCallDeps["findAction"] = (id) =>
      findFollowedAction(store.get(configFieldsAtomMap.selectionToolbar), id)
    if (options.preview) return createLayoutCallRunner(createPreviewFunctions(findAction))
    return createLayoutCallRunner(
      // oxlint-disable-next-line react/refs -- the factory stores callbacks; they read the ref only when a call runs
      createCustomActionFunctions({
        client: orpcClient,
        queries: layoutQueries,
        // Asked when a read runs, not taken from this render: the account may
        // have changed in another tab since, and the page not been told yet.
        readUserId: async () => (await authClient.getSession()).data?.user.id ?? null,
        saveToApp: async (payload) => await sendMessage("saveToConnectedApp", { payload }),
        findAction,
        saveNotes: (request) => latest.current.saveNotes(request),
        dialogClosed: () =>
          new Promise<void>((resolve) => {
            if (!store.get(saveToNotebaseDialogAtom).open) {
              resolve()
              return
            }
            const stop = store.sub(saveToNotebaseDialogAtom, () => {
              if (store.get(saveToNotebaseDialogAtom).open) return
              stop()
              resolve()
            })
          }),
        getOrigin: () => latest.current.getNoteOrigin(),
        surface: options.surface,
        notices: createLayoutCallNotices(options.actionId),
      }),
    )
  }, [store, options.surface, options.actionId, options.preview])

  return useMemo<LayoutCallsOptions>(
    () => ({
      run,
      label: (trigger) =>
        getLayoutCallLabel(trigger, {
          findAction: (id) => findFollowedAction(selectionToolbar, id),
          // Maimemo's connection is the account's, which a save finds out:
          // an action set up for it is taken at its word, as its own button does.
          connected: { anki: ankiConnected, maimemo: true },
          notebaseName: (id) => {
            setNamesNotebases(true)
            return notebases?.find((notebase) => notebase.id === id)?.name
          },
        }),
    }),
    [run, selectionToolbar, ankiConnected, notebases],
  )
}
