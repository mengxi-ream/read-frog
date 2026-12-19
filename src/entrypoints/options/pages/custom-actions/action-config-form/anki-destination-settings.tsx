import type { ActionAnkiSettings, AnkiFieldMapping } from "@/types/config/connected-apps"
import { IconChevronsRight } from "@tabler/icons-react"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/base-ui/select"
import { ANKI_ORIGIN_FIELD_ID } from "@/types/config/connected-apps"
import {
  getAnkiSetupProblem,
  getAnkiSourceFieldIds,
  getUndecidedAnkiFieldIds,
} from "@/utils/connected-apps/action-settings"
import { isAnnotationField } from "@/utils/layout-host/slots"
import { sendMessage } from "@/utils/message"
import { cn } from "@/utils/styles/utils"
import {
  createNewAnkiSettings,
  getAnkiDefaultNames,
  useConnectedAppNames,
} from "../connected-apps/use-connected-apps"
import { t, useSaveSettings } from "./save-to-settings"

const CREATE = "@create"
const SKIP = "@skip"

function unique(names: readonly string[]) {
  return [...new Set(names.filter(Boolean))]
}

/**
 * Mappings for a note type of the reader's own: each field, annotations
 * included, into the Anki field of the same name, ignoring case. A field with
 * no namesake is left: an annotation not saved, any other undecided.
 */
function matchByName(
  sources: Array<{ id: string; name: string; annotation: boolean }>,
  modelFields: readonly string[],
): Pick<ActionAnkiSettings, "mappings" | "skippedFieldIds"> {
  const byLowerName = new Map(modelFields.map((field) => [field.toLowerCase(), field]))
  const mappings: AnkiFieldMapping[] = []
  const skipped: string[] = []
  for (const source of sources) {
    const match = byLowerName.get(source.name.trim().toLowerCase())
    if (match) mappings.push({ fieldId: source.id, ankiField: match })
    else if (source.annotation) skipped.push(source.id)
  }
  return { mappings, ...(skipped.length > 0 && { skippedFieldIds: skipped }) }
}

function MappingRow({
  label,
  value,
  targets,
  onChange,
}: {
  label: string
  /** The Anki field, SKIP, or null while undecided. */
  value: string | null
  targets: readonly string[]
  onChange: (value: string) => void
}) {
  const undecided = value === null
  const items = [
    ...targets.map((target) => ({ value: target, label: target })),
    { value: SKIP, label: t("anki.skip") },
  ]
  return (
    <div className="grid grid-cols-[minmax(0,8rem)_auto_minmax(0,1fr)] items-center gap-2">
      <span className="truncate text-sm">{label}</span>
      <IconChevronsRight className="size-3.5 text-muted-foreground" />
      <Select<string | null>
        value={value}
        items={items}
        onValueChange={(next) => next && onChange(next)}
      >
        <SelectTrigger
          size="sm"
          className={cn("w-full", undecided && "border-warning text-warning")}
        >
          <SelectValue placeholder={t("anki.undecided")} />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  )
}

/** The Anki card's settings: the deck, the note type, and where each field goes. */
export function AnkiDestinationSettings({
  enabled,
  onChange,
}: {
  enabled: boolean
  onChange: (anki: ActionAnkiSettings) => void
}) {
  const { values } = useSaveSettings()
  const anki = values.anki
  const decks = useConnectedAppNames({ app: "anki", query: "decks" }, enabled)
  const models = useConnectedAppNames({ app: "anki", query: "models" }, enabled)
  const ownModel = enabled && anki && !anki.createdModelFields ? anki.modelName : null
  const modelFields = useConnectedAppNames(
    { app: "anki", query: "modelFields", modelName: ownModel ?? "" },
    ownModel !== null,
  )

  if (!enabled || !anki)
    return <p className="text-xs text-muted-foreground">{t("anki.turnOnHint")}</p>

  const defaults = getAnkiDefaultNames(values.name)
  const createName = anki.createdModelFields ? anki.modelName : defaults.modelName
  const offline = decks.isError || models.isError

  const sources = getAnkiSourceFieldIds(values).map((id) => {
    const field = values.outputSchema.find((item) => item.id === id)
    return {
      id,
      name: field?.name ?? defaults.originFieldName,
      annotation: field ? isAnnotationField(field) : false,
    }
  })
  // The note type's fields, once known. A mapping into one it doesn't have
  // shows as undecided, to be mapped again.
  const noteTypeFields = anki.createdModelFields ?? modelFields.data ?? null
  const valueOf = (fieldId: string) => {
    const mapped = anki.mappings.find((mapping) => mapping.fieldId === fieldId)?.ankiField
    if (mapped === undefined) return (anki.skippedFieldIds ?? []).includes(fieldId) ? SKIP : null
    return noteTypeFields === null || noteTypeFields.includes(mapped) ? mapped : null
  }

  const setMapping = (fieldId: string, value: string) => {
    const mappings = anki.mappings.filter((mapping) => mapping.fieldId !== fieldId)
    const skipped = (anki.skippedFieldIds ?? []).filter((id) => id !== fieldId)
    onChange({
      ...anki,
      mappings: value === SKIP ? mappings : [...mappings, { fieldId, ankiField: value }],
      skippedFieldIds: value === SKIP ? [...skipped, fieldId] : skipped,
    })
  }

  const chooseModel = async (value: string) => {
    if (value === CREATE) {
      // Under a new name when Anki's note type of this name lacks a field.
      onChange({ ...(await createNewAnkiSettings(values)), deckName: anki.deckName })
      return
    }
    const result = await sendMessage("queryConnectedApp", {
      request: { app: "anki", query: "modelFields", modelName: value },
    }).catch(() => null)
    const fields = result?.ok ? result.names : []
    onChange({
      enabled: true,
      deckName: anki.deckName,
      modelName: value,
      ...matchByName(sources, fields),
    })
  }

  const deckItems = unique([anki.deckName, ...(decks.data ?? [])])
  const modelItems = [
    { value: CREATE, label: t("anki.createNoteType", [createName]) },
    ...unique([...(ownModel ? [ownModel] : []), ...(models.data ?? [])])
      .filter((name) => !anki.createdModelFields || name !== anki.modelName)
      .map((name) => ({ value: name, label: name })),
  ]
  const targets = noteTypeFields ?? unique(anki.mappings.map((mapping) => mapping.ankiField))
  const undecided = new Set(getUndecidedAnkiFieldIds(values, anki))
  const problem = getAnkiSetupProblem(values, anki, modelFields.data ?? null)
  const emptyFirstField = problem?.kind === "first_field_empty" ? problem.firstField : null
  const rows = anki.createdModelFields
    ? sources.filter((source) => undecided.has(source.id))
    : sources

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
          {t("anki.deck")}
          <Select<string>
            value={anki.deckName}
            items={deckItems.map((name) => ({ value: name, label: name }))}
            onValueChange={(deckName) => deckName && onChange({ ...anki, deckName })}
          >
            <SelectTrigger size="sm" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {deckItems.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </label>
        <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
          {t("anki.noteType")}
          <Select<string>
            value={anki.createdModelFields ? CREATE : anki.modelName}
            items={modelItems}
            onValueChange={(value) => value && void chooseModel(value)}
          >
            <SelectTrigger size="sm" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {modelItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </label>
      </div>

      {offline && <p className="text-xs text-warning">{t("anki.offline")}</p>}

      {emptyFirstField && (
        <p className="text-xs text-warning">{t("anki.firstFieldEmpty", [emptyFirstField])}</p>
      )}

      {anki.createdModelFields && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-1.5">
            {anki.createdModelFields.map((field) => (
              <span key={field} className="rounded-md bg-muted px-2 py-0.5 text-xs">
                {field}
              </span>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t("anki.fieldsHint")}</p>
        </div>
      )}

      {rows.length > 0 && (
        <div className="flex flex-col gap-2">
          {anki.createdModelFields ? (
            <p className="text-xs text-warning">{t("anki.undecidedHint")}</p>
          ) : (
            <div className="grid grid-cols-[minmax(0,8rem)_auto_minmax(0,1fr)] gap-2 text-xs text-muted-foreground">
              <span>{t("anki.mappingAction")}</span>
              <span />
              <span>{t("anki.mappingAnki")}</span>
            </div>
          )}
          {rows.map((source) => (
            <MappingRow
              key={source.id}
              label={source.id === ANKI_ORIGIN_FIELD_ID ? defaults.originFieldName : source.name}
              value={valueOf(source.id)}
              targets={targets}
              onChange={(value) => setMapping(source.id, value)}
            />
          ))}
          {!anki.createdModelFields && (
            <p className="text-xs text-muted-foreground">{t("anki.joinHint")}</p>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t("anki.duplicateHint")}</p>
    </div>
  )
}
