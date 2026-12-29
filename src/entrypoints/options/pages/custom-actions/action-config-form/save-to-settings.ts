import type { SaveDestination } from "@/types/config/connected-apps"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { useSelector } from "@tanstack/react-store"
import { useAutosaveContext } from "@/components/form/use-autosave"
import { i18n } from "@/utils/i18n"
import { useActionEditor } from "./action-editor"

export function t(key: string, substitutions?: string[]) {
  const translate = i18n.t as (key: string, substitutions?: string[]) => string
  return translate(`connectedApps.editor.${key}`, substitutions)
}

export function destinationName(destination: SaveDestination) {
  return i18n.t(`connectedApps.names.${destination}`)
}

type SaveFields = Pick<
  SelectionToolbarCustomAction,
  "name" | "outputSchema" | "saveDestination" | "anki" | "maimemo" | "notebaseConnection"
>

/** The action's save settings as the form holds them, and a way to change them. */
export function useSaveSettings() {
  const { form } = useActionEditor().state
  const autosave = useAutosaveContext()
  const values: SaveFields = useSelector(
    form.store,
    (state) => {
      const { name, outputSchema, saveDestination, anki, maimemo, notebaseConnection } =
        state.values
      return { name, outputSchema, saveDestination, anki, maimemo, notebaseConnection }
    },
    {
      compare: (a, b) =>
        a.name === b.name &&
        a.outputSchema === b.outputSchema &&
        a.saveDestination === b.saveDestination &&
        a.anki === b.anki &&
        a.maimemo === b.maimemo &&
        a.notebaseConnection === b.notebaseConnection,
    },
  )
  const update = (patch: Partial<Pick<SaveFields, "saveDestination" | "anki" | "maimemo">>) => {
    autosave.edit(
      () => {
        for (const [key, value] of Object.entries(patch)) {
          form.setFieldValue(key as "anki", value as never)
        }
      },
      { immediate: true },
    )
  }
  return { values, update }
}
