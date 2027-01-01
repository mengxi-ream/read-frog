import type { ActionMaimemoSettings } from "@/types/config/connected-apps"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/base-ui/select"
import {
  getMaimemoWordFieldChoices,
  resolveMaimemoWordField,
} from "@/utils/connected-apps/action-settings"
import { cn } from "@/utils/styles/utils"
import { MaimemoNotepadPicker } from "./maimemo-notepad-picker"
import { t, useSaveSettings } from "./save-to-settings"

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
  const maimemo = values.maimemo

  if (!enabled && !waitingForWordField) {
    return <p className="text-xs text-muted-foreground">{t("maimemo.turnOnHint")}</p>
  }

  const wordField = enabled ? resolveMaimemoWordField(values, maimemo) : null
  const fieldItems = getMaimemoWordFieldChoices(values, wordField?.id).map((field) => ({
    value: field.id,
    label: field.name,
  }))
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

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 text-xs text-muted-foreground">
          {t("maimemo.notepad")}
          <MaimemoNotepadPicker maimemo={maimemo} onChange={onChange} />
        </div>
        {wordFieldSelect}
      </div>
      <p className="text-xs text-muted-foreground">{t("maimemo.wordOnly")}</p>
    </div>
  )
}
