import type { ConnectedAppId, SaveDestination } from "@/types/config/connected-apps"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { ConnectedAppQueryRequest, MaimemoNotepadOption } from "@/utils/connected-apps/types"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useSetAtom, useStore } from "jotai"
import { useEffect } from "react"
import { toastManager } from "@/components/ui/base-ui/toast"
import { configFieldsAtomMap, writeConfigAtom } from "@/utils/atoms/config"
import { patchActionConfigAtom } from "@/utils/atoms/entity-config"
import { authClient } from "@/utils/auth/auth-client"
import {
  createDefaultAnkiSettings,
  createDefaultMaimemoSettings,
  pickDefaultMaimemoNotepad,
  pickNewAnkiModelName,
  resolveMaimemoWordField,
  withConnectedAppTurnedOff,
  withUndecidedAnkiFieldsSkipped,
} from "@/utils/connected-apps/action-settings"
import { ConnectedAppRequestError } from "@/utils/connected-apps/types"
import {
  findSelectionToolbarAction,
  getSelectionToolbarActions,
  patchSelectionToolbarAction,
  replaceSelectionToolbarAction,
} from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { orpc } from "@/utils/orpc/client"

/** The names a new setup starts with, in the reader's language. */
export function getAnkiDefaultNames(actionName: string) {
  return {
    deckName: i18n.t("name"),
    modelName: i18n.t("connectedApps.anki.modelName", [actionName]),
    originFieldName: i18n.t("connectedApps.anki.originField"),
  }
}

/** The title of the notepad Read Frog makes, in the reader's language. */
export function getDefaultMaimemoNotepadTitle() {
  return i18n.t("name")
}

async function queryAnkiNames(request: ConnectedAppQueryRequest): Promise<string[] | null> {
  const result = await sendMessage("queryConnectedApp", { request }).catch(() => null)
  return result?.ok ? result.names : null
}

/**
 * The note type name for a new Anki setup, checked against the connected Anki
 * (`pickNewAnkiModelName`). Anki not answering: `baseName`, unchecked.
 */
export async function resolveNewAnkiModelName(
  baseName: string,
  fields: readonly string[],
): Promise<string> {
  const models = await queryAnkiNames({ app: "anki", query: "models" })
  if (!models) return baseName
  return pickNewAnkiModelName(baseName, fields, models, (modelName) =>
    queryAnkiNames({ app: "anki", query: "modelFields", modelName }),
  )
}

/** A new Anki setup for the action, its note type name checked against the connected Anki. */
export async function createNewAnkiSettings(
  action: Pick<SelectionToolbarCustomAction, "name" | "outputSchema">,
) {
  const anki = createDefaultAnkiSettings(action, getAnkiDefaultNames(action.name))
  const modelName = await resolveNewAnkiModelName(anki.modelName, anki.createdModelFields ?? [])
  return { ...anki, modelName }
}

/** The query holding the notepads in the connected Maimemo account, per Read Frog account. */
export function maimemoNotepadsQueryKey(userId: string | undefined) {
  return ["maimemo-notepads", userId ?? "guest"] as const
}

const MAIMEMO_NOTEPADS_STALE_MS = 30_000

async function fetchMaimemoNotepads(): Promise<MaimemoNotepadOption[]> {
  const result = await sendMessage("listMaimemoNotepads")
  if (!result.ok) throw new ConnectedAppRequestError(result.error)
  return result.notepads
}

/**
 * The notepads in the connected Maimemo account, for the picker: the same
 * list turning Maimemo on picks from. A failure is a ConnectedAppRequestError.
 */
export function useMaimemoNotepads(enabled: boolean) {
  const { data: session } = authClient.useSession()
  const userId = session?.user?.id
  return useQuery({
    queryKey: maimemoNotepadsQueryKey(userId),
    queryFn: fetchMaimemoNotepads,
    enabled: enabled && userId !== undefined,
    retry: false,
    staleTime: MAIMEMO_NOTEPADS_STALE_MS,
    meta: { suppressToast: true },
  })
}

/**
 * Makes a notepad in the connected Maimemo account, says so, and adds it to
 * the picker's list. A failure is a ConnectedAppRequestError.
 */
export function useCreateMaimemoNotepad() {
  const queryClient = useQueryClient()
  const { data: session } = authClient.useSession()
  const userId = session?.user?.id
  return async (title: string): Promise<MaimemoNotepadOption> => {
    const result = await sendMessage("createMaimemoNotepad", {
      notepad: { title, brief: i18n.t("connectedApps.maimemoNotepadBrief") },
    })
    if (!result.ok) throw new ConnectedAppRequestError(result.error)
    queryClient.setQueryData<MaimemoNotepadOption[]>(
      maimemoNotepadsQueryKey(userId),
      (notepads) => notepads && [...notepads, result.notepad],
    )
    toastManager.add({
      type: "success",
      title: i18n.t("connectedApps.maimemoNotepadCreated", [result.notepad.title]),
    })
    return result.notepad
  }
}

// Picking notepads, for an action being turned on or for a Maimemo just
// connected, runs one at a time: two at once would each find none to use and
// each make one.
let maimemoPickQueue: Promise<unknown> = Promise.resolve()

function inMaimemoPickQueue<T>(run: () => Promise<T>): Promise<T> {
  const next = maimemoPickQueue.then(run, run)
  maimemoPickQueue = next.catch(() => {})
  return next
}

/**
 * The connected Maimemo account's notepads, read through the picker's query
 * (so one just made is in it), and the making of Read Frog's notepad.
 */
function useMaimemoNotepadSource() {
  const queryClient = useQueryClient()
  const { data: session } = authClient.useSession()
  const userId = session?.user?.id
  const createNotepad = useCreateMaimemoNotepad()

  const list = () =>
    queryClient.query({
      queryKey: maimemoNotepadsQueryKey(userId),
      queryFn: fetchMaimemoNotepads,
      staleTime: MAIMEMO_NOTEPADS_STALE_MS,
    })

  /** The notepad made; null when Maimemo makes no more for the account, which a toast says. */
  const makeDefault = async (): Promise<MaimemoNotepadOption | null> => {
    try {
      return await createNotepad(getDefaultMaimemoNotepadTitle())
    } catch (error) {
      if (!(error instanceof ConnectedAppRequestError) || error.error.reason !== "notepad_limit") {
        throw error
      }
      toastManager.add({ type: "warning", title: i18n.t("connectedApps.maimemoNotepadLimit") })
      return null
    }
  }

  return { list, makeDefault }
}

/** Says why an app couldn't be turned on for an action. */
export function showTurnOnFailedToast(error: unknown) {
  const failure = error instanceof ConnectedAppRequestError ? error.error : null
  toastManager.add({
    type: "error",
    title:
      failure?.kind === "rejected" && failure.message
        ? i18n.t("connectedApps.settings.maimemo.turnOnRefused", [failure.message])
        : i18n.t("connectedApps.settings.maimemo.turnOnFailed"),
  })
}

/**
 * The app's settings for an action being turned on: the ones it had, or a
 * new setup. Null for Maimemo when the action has no word field and none is
 * picked: it cannot be turned on until one is. Maimemo with no notepad yet
 * gets one now, picked from the reader's (`pickDefaultMaimemoNotepad`) or
 * made; Maimemo failing to answer throws, and nothing should be turned on.
 * When Maimemo makes no more notepads, it is on with none picked, so the
 * picker shows.
 */
export function useTurnedOnSettings() {
  const store = useStore()
  const notepadSource = useMaimemoNotepadSource()

  const pickNotepad = (actionId: string) =>
    inMaimemoPickQueue(async (): Promise<MaimemoNotepadOption | null> => {
      const notepads = await notepadSource.list()
      const usedIds = getSelectionToolbarActions(
        store.get(configFieldsAtomMap.selectionToolbar),
      ).flatMap((action) =>
        action.id !== actionId && action.maimemo?.notepadId ? [action.maimemo.notepadId] : [],
      )
      return (
        pickDefaultMaimemoNotepad(notepads, usedIds, getDefaultMaimemoNotepadTitle()) ??
        (await notepadSource.makeDefault())
      )
    })

  return async (
    action: SelectionToolbarCustomAction,
    app: ConnectedAppId,
    wordFieldId?: string,
  ): Promise<Partial<SelectionToolbarCustomAction> | null> => {
    if (app === "anki") {
      return {
        anki: action.anki ? { ...action.anki, enabled: true } : await createNewAnkiSettings(action),
      }
    }
    const kept = action.maimemo && {
      ...action.maimemo,
      enabled: true,
      ...(wordFieldId && { wordFieldId }),
    }
    if (!resolveMaimemoWordField(action, kept ?? { wordFieldId })) return null
    if (kept?.notepadId) return { maimemo: kept }
    const notepad = await pickNotepad(action.id)
    if (!kept) {
      const title = notepad?.title ?? getDefaultMaimemoNotepadTitle()
      return { maimemo: createDefaultMaimemoSettings({ id: notepad?.id, title }, wordFieldId) }
    }
    return {
      maimemo: notepad ? { ...kept, notepadId: notepad.id, notepadTitle: notepad.title } : kept,
    }
  }
}

/**
 * Readies a Maimemo account the reader has just connected: makes Read Frog's
 * notepad in an account that has none, and gives every action with Maimemo
 * on but no notepad in this account one, picked as turning it on would.
 * Maimemo not answering, or making no more notepads, changes nothing: the
 * actions' rows and pickers say what is missing.
 */
export function useSetUpMaimemoNotepads() {
  const store = useStore()
  const writeConfig = useSetAtom(writeConfigAtom)
  const notepadSource = useMaimemoNotepadSource()

  return () =>
    inMaimemoPickQueue(async () => {
      const notepads = await notepadSource.list()
      const listed = new Set(notepads.map((notepad) => notepad.id))
      const usableId = (action: SelectionToolbarCustomAction) => {
        const id = action.maimemo?.notepadId
        return id !== undefined && listed.has(id) ? id : undefined
      }
      const actions = getSelectionToolbarActions(store.get(configFieldsAtomMap.selectionToolbar))
      const unset = new Map(
        actions.flatMap((action) =>
          action.maimemo?.enabled && usableId(action) === undefined
            ? [[action.id, action.maimemo.notepadId] as const]
            : [],
        ),
      )
      if (unset.size === 0) {
        if (notepads.length === 0) await notepadSource.makeDefault()
        return
      }
      const notepad =
        pickDefaultMaimemoNotepad(
          notepads,
          actions.flatMap((action) => usableId(action) ?? []),
          getDefaultMaimemoNotepadTitle(),
        ) ?? (await notepadSource.makeDefault())
      if (!notepad) return
      await writeConfig((current) => {
        let selectionToolbar = current.selectionToolbar
        for (const action of getSelectionToolbarActions(selectionToolbar)) {
          // Left alone once the reader has picked another meanwhile.
          if (
            !action.maimemo?.enabled ||
            !unset.has(action.id) ||
            action.maimemo.notepadId !== unset.get(action.id)
          ) {
            continue
          }
          selectionToolbar = patchSelectionToolbarAction(selectionToolbar, action.id, {
            maimemo: { ...action.maimemo, notepadId: notepad.id, notepadTitle: notepad.title },
          })
        }
        return selectionToolbar === current.selectionToolbar ? {} : { selectionToolbar }
      })
    }).catch(() => {})
}

/** Changes to actions and connections made from the Connected apps section. */
export function useConnectedAppChanges() {
  const store = useStore()
  const queryClient = useQueryClient()
  const patchAction = useSetAtom(patchActionConfigAtom)
  const writeConfig = useSetAtom(writeConfigAtom)
  const turnedOnSettings = useTurnedOnSettings()

  const findAction = (actionId: string) =>
    findSelectionToolbarAction(store.get(configFieldsAtomMap.selectionToolbar), actionId)

  /**
   * Whether it is on now: "needs_word_field" for Maimemo on an action with no
   * word field, "failed" when Maimemo couldn't be asked (said in a toast).
   */
  const turnOn = async (
    actionId: string,
    app: ConnectedAppId,
    wordFieldId?: string,
  ): Promise<"on" | "needs_word_field" | "failed"> => {
    const action = findAction(actionId)
    if (!action) return "failed"
    let changes: Partial<SelectionToolbarCustomAction> | null
    try {
      changes = await turnedOnSettings(action, app, wordFieldId)
    } catch (error) {
      showTurnOnFailedToast(error)
      return "failed"
    }
    if (!changes) return "needs_word_field"
    await patchAction({ id: actionId, changes })
    return "on"
  }

  const turnOff = async (actionId: string, app: ConnectedAppId) => {
    const action = findAction(actionId)
    if (!action) return
    const { anki, maimemo, saveDestination } = withConnectedAppTurnedOff(action, app)
    await patchAction({ id: actionId, changes: { anki, maimemo, saveDestination } })
  }

  const setDefault = async (actionId: string, destination: SaveDestination) => {
    await patchAction({ id: actionId, changes: { saveDestination: destination } })
  }

  /** Leaves out (doesn't save) the fields Anki has no decision for yet. */
  const skipUndecidedAnki = async (actionId: string) => {
    const action = findAction(actionId)
    if (!action?.anki) return
    await patchAction({
      id: actionId,
      changes: { anki: withUndecidedAnkiFieldsSkipped(action, action.anki) },
    })
  }

  /**
   * Forgets the connection: Anki's in the settings, which reach the reader's
   * other browsers when settings sync; Maimemo's for the reader's account, in
   * every browser (left as it was when the account can't be reached). Every
   * action keeps its settings for the app, to work again on reconnecting; one
   * whose default was the app saves to the Notebase from now on.
   */
  const disconnect = async (app: ConnectedAppId) => {
    if (app === "maimemo") {
      const result = await sendMessage("disconnectMaimemo").catch(() => null)
      if (!result?.ok) {
        toastManager.add({
          type: "error",
          title: i18n.t("connectedApps.settings.maimemo.disconnectFailed"),
        })
        return
      }
      queryClient.setQueriesData(
        { queryKey: orpc.maimemoConnection.status.key() },
        { connected: false, connectedAt: null, scopes: [] },
      )
    }
    await writeConfig((current) => {
      let selectionToolbar = current.selectionToolbar
      for (const action of getSelectionToolbarActions(selectionToolbar)) {
        if (action.saveDestination === app) {
          selectionToolbar = replaceSelectionToolbarAction(selectionToolbar, {
            ...action,
            saveDestination: "notebase",
          })
        }
      }
      if (app === "maimemo") return { selectionToolbar }
      const connectedApps = {
        ...current.connectedApps,
        anki: { ...current.connectedApps.anki, connected: false },
      }
      return { selectionToolbar, connectedApps }
    })
  }

  return { turnOn, turnOff, setDefault, skipUndecidedAnki, disconnect }
}

/** What every list `useConnectedAppNames` reads is kept under. */
export const CONNECTED_APP_NAMES_QUERY_KEY = ["connected-app"] as const

/**
 * Names from a connected app for a picker: none until the app first answers.
 * A read that fails puts the query in error, with a ConnectedAppRequestError
 * that says why, and leaves in `data` the names an earlier read gave. Read
 * again, when old or failed, as the reader comes back to the window: told
 * that Anki can't be reached, they go and open it.
 */
export function useConnectedAppNames(request: ConnectedAppQueryRequest, enabled: boolean) {
  const queryClient = useQueryClient()

  // React Query reads again when the page comes into view. Focus alone, as
  // when Anki's window was in front of this one, needs its own listener.
  useEffect(() => {
    if (!enabled) return undefined
    const refetch = () => {
      void queryClient.refetchQueries(
        { queryKey: CONNECTED_APP_NAMES_QUERY_KEY, type: "active", stale: true },
        { cancelRefetch: false },
      )
    }
    window.addEventListener("focus", refetch)
    return () => window.removeEventListener("focus", refetch)
  }, [queryClient, enabled])

  return useQuery({
    queryKey: [...CONNECTED_APP_NAMES_QUERY_KEY, request],
    queryFn: async () => {
      const result = await sendMessage("queryConnectedApp", { request })
      if (!result.ok) throw new ConnectedAppRequestError(result.error)
      return result.names
    },
    enabled,
    retry: false,
    staleTime: 30_000,
    meta: { suppressToast: true },
  })
}
