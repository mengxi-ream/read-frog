import type { ConnectedAppId, SaveDestination } from "@/types/config/connected-apps"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { ConnectedAppQueryRequest } from "@/utils/connected-apps/types"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useSetAtom, useStore } from "jotai"
import { toastManager } from "@/components/ui/base-ui/toast"
import { configFieldsAtomMap, writeConfigAtom } from "@/utils/atoms/config"
import { patchActionConfigAtom } from "@/utils/atoms/entity-config"
import {
  createDefaultAnkiSettings,
  createDefaultMaimemoSettings,
  pickNewAnkiModelName,
  resolveMaimemoWordField,
  withConnectedAppTurnedOff,
  withUndecidedAnkiFieldsSkipped,
} from "@/utils/connected-apps/action-settings"
import { ConnectedAppRequestError } from "@/utils/connected-apps/types"
import {
  findSelectionToolbarAction,
  getSelectionToolbarActions,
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

/**
 * The app's settings for the action, turned on: the ones it had, or a new
 * setup. Null for Maimemo when the action has no word field and none is
 * picked: it cannot be turned on until one is.
 */
export async function turnedOnSettings(
  action: SelectionToolbarCustomAction,
  app: ConnectedAppId,
  wordFieldId?: string,
): Promise<Partial<SelectionToolbarCustomAction> | null> {
  if (app === "anki") {
    return {
      anki: action.anki ? { ...action.anki, enabled: true } : await createNewAnkiSettings(action),
    }
  }
  const maimemo = action.maimemo
    ? { ...action.maimemo, enabled: true, ...(wordFieldId && { wordFieldId }) }
    : createDefaultMaimemoSettings(getDefaultMaimemoNotepadTitle(), wordFieldId)
  return resolveMaimemoWordField(action, maimemo) ? { maimemo } : null
}

/** Changes to actions and connections made from the Connected apps section. */
export function useConnectedAppChanges() {
  const store = useStore()
  const queryClient = useQueryClient()
  const patchAction = useSetAtom(patchActionConfigAtom)
  const writeConfig = useSetAtom(writeConfigAtom)

  const findAction = (actionId: string) =>
    findSelectionToolbarAction(store.get(configFieldsAtomMap.selectionToolbar), actionId)

  /** Whether it is on now: false for Maimemo on an action with no word field. */
  const turnOn = async (actionId: string, app: ConnectedAppId, wordFieldId?: string) => {
    const action = findAction(actionId)
    const changes = action && (await turnedOnSettings(action, app, wordFieldId))
    if (!changes) return false
    await patchAction({ id: actionId, changes })
    return true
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

/**
 * Names from a connected app for a picker; none while the app cannot be reached.
 * A failure is a ConnectedAppRequestError, which says why.
 */
export function useConnectedAppNames(request: ConnectedAppQueryRequest, enabled: boolean) {
  return useQuery({
    queryKey: ["connected-app", request],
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
