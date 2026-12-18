import type { ActionMaimemoSettings } from "@/types/config/connected-apps"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/base-ui/select"
import { resolveMaimemoWordField } from "@/utils/connected-apps/action-settings"
import { ConnectedAppRequestError } from "@/utils/connected-apps/types"
import { cn } from "@/utils/styles/utils"
import {
  getDefaultMaimemoNotepadTitle,
  useConnectedAppNames,
} from "../connected-apps/use-connected-apps"
import { t, useSaveSettings } from "./save-to-settings"

/**
 * Why the notepads couldn't be listed. Only an unreachable Maimemo is "can't
 * reach": a refused request gets Maimemo's own words, so the line doesn't
 * contradict the "Connected" the Connected apps card shows.
 */
function notepadsProblem(error: Error): string {
  const failure = error instanceof ConnectedAppRequestError ? error.error : null
  if (failure?.kind === "needs_setup") return t("maimemo.connectFirst")
  if (failure?.kind === "rejected") {
    return t("maimemo.notepadsRefused", [
      failure.message ?? failure.code ?? String(failure.status ?? failure.reason),
    ])
  }
  return t("maimemo.offline")
}

/** The Maimemo card's settings: the notepad, and which field holds the word. */
export function MaimemoDestinationSettings({
  enabled,
  waitingForWordField,
  onChange,
  onPickWordFieldToTurnOn,
}: {
  enabled: boolean
  /** Turned on, on an action with no word field: on once one is picked. */
  waitingForWordField: boolean
  onChange: (maimemo: ActionMaimemoSettings) => void
  onPickWordFieldToTurnOn: (wordFieldId: string) => void
}) {
  const { values } = useSaveSettings()
  const notepads = useConnectedAppNames({ app: "maimemo", query: "notepads" }, enabled)
  const maimemo = values.maimemo

  if (!enabled && !waitingForWordField) {
    return <p className="text-xs text-muted-foreground">{t("maimemo.turnOnHint")}</p>
  }

  const wordField = enabled ? resolveMaimemoWordField(values, maimemo) : null
  const fieldItems = values.outputSchema.map((field) => ({ value: field.id, label: field.name }))
  const wordFieldSelect = (
    <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
      {waitingForWordField ? t("maimemo.pickWordField") : t("maimemo.wordField")}
      <Select<string | null>
        value={wordField?.id ?? null}
        items={fieldItems}
        onValueChange={(wordFieldId) => {
          if (!wordFieldId) return
          if (!enabled || !maimemo) onPickWordFieldToTurnOn(wordFieldId)
          else onChange({ ...maimemo, wordFieldId })
        }}
      >
        <SelectTrigger
          size="sm"
          className={cn("w-full", !wordField && "border-warning text-warning")}
        >
          <SelectValue placeholder={t("maimemo.pickWordFieldPlaceholder")} />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {fieldItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </label>
  )

  if (!enabled || !maimemo) {
    return <div className="flex flex-col gap-3">{wordFieldSelect}</div>
  }

  const fetched = notepads.data ?? []
  const defaultTitle = getDefaultMaimemoNotepadTitle()
  const titles = [...new Set([maimemo.notepadTitle, defaultTitle, ...fetched])]
  const label = (title: string) =>
    notepads.isSuccess && !fetched.includes(title) ? t("maimemo.createNotepad", [title]) : title
  const notepadItems = titles.map((title) => ({ value: title, label: label(title) }))

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
          {t("maimemo.notepad")}
          <Select<string>
            value={maimemo.notepadTitle}
            items={notepadItems}
            onValueChange={(notepadTitle) => notepadTitle && onChange({ ...maimemo, notepadTitle })}
          >
            <SelectTrigger size="sm" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {notepadItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </label>
        {wordFieldSelect}
      </div>
      {notepads.isError && (
        <p className="text-xs text-warning">{notepadsProblem(notepads.error)}</p>
      )}
      <p className="text-xs text-muted-foreground">{t("maimemo.wordOnly")}</p>
    </div>
  )
}
