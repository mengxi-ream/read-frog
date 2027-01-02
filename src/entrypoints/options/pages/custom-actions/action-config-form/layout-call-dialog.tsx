import type { LayoutNotebaseColumn } from "./use-layout-notebases"
import type { SelectionToolbarCustomActionOutputField } from "@/types/config/selection-toolbar"
import type { I18nKey } from "@/utils/i18n"
import type { LayoutIdRef } from "@/utils/layout-calls/usage"
import { formatFieldRef } from "@read-frog/layout-engine/contract"
import { IconChevronsRight } from "@tabler/icons-react"
import { useMemo, useState } from "react"
import { SaveDestinationIcon } from "@/components/connected-app-icon"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/base-ui/alert"
import { Button } from "@/components/ui/base-ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/base-ui/dialog"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldTitle,
} from "@/components/ui/base-ui/field"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/base-ui/select"
import { Switch } from "@/components/ui/base-ui/switch"
import { env } from "@/env"
import { isSelectionOutputField } from "@/utils/constants/custom-action"
import { i18n } from "@/utils/i18n"
import { buildNotebaseSnippet, itemExpression } from "@/utils/layout-calls/snippets"
import { cn } from "@/utils/styles/utils"
import { useLayoutNotebases } from "./use-layout-notebases"

type Field = SelectionToolbarCustomActionOutputField

const CALLS_PREFIX = "options.selectionToolbar.customActions.form.layout.calls"
const NOTEBASE_PREFIX = "options.selectionToolbar.customActions.form.notebase"

/** The keys under a prefix, without it. */
type KeysUnder<Prefix extends string, Key = I18nKey> = Key extends `${Prefix}.${infer Rest}`
  ? Rest
  : never

const translate = i18n.t as (key: string, substitutions?: string[]) => string

export function tCalls(key: KeysUnder<typeof CALLS_PREFIX>, substitutions?: string[]): string {
  return translate(`${CALLS_PREFIX}.${key}`, substitutions)
}

function tNotebase(key: KeysUnder<typeof NOTEBASE_PREFIX>): string {
  return translate(`${NOTEBASE_PREFIX}.${key}`)
}

// The "don't save" choice of a column select. Column ids are UUIDs, so it
// never collides with one.
const SKIP = "read-frog:skip"
// Stands for the whole answer in the "what to save" select; a field's id never is this.
const WHOLE = "read-frog:whole"

// What can go into a column: a name to show, an example of it, and the Liquid
// expression that reads it. `itemKey`: in a list, the key of an item it reads.
interface Source {
  key: string
  label: string
  example: string
  expression: string
  itemKey?: string
}

/** The items of a field whose sample value is a JSON list of objects; null when it is none. */
function sampleItems(value: string | undefined): Array<Record<string, unknown>> | null {
  try {
    const parsed: unknown = JSON.parse(value ?? "")
    const isItems =
      Array.isArray(parsed) &&
      parsed.length > 0 &&
      parsed.every((item) => item !== null && typeof item === "object" && !Array.isArray(item))
    return isItems ? (parsed as Array<Record<string, unknown>>) : null
  } catch {
    return null
  }
}

/** A sample item's value as the mapping rows show it. */
function exampleText(value: unknown): string {
  if (typeof value === "string") return value
  return value === undefined || value === null ? "" : JSON.stringify(value)
}

const SELECTION_SOURCE_KEY = "read-frog:selection"
// One list for "none yet": a new one each render would undo every memo on it.
const NO_COLUMNS: readonly LayoutNotebaseColumn[] = []

function selectionSource(): Source {
  return {
    key: SELECTION_SOURCE_KEY,
    label: tCalls("selection"),
    example: tCalls("selectionExample"),
    expression: "ctx.selection",
  }
}

function ColumnSelect({
  label,
  value,
  columns,
  onChange,
  skipLabel,
}: {
  /** What the column is picked for: the select's name for a screen reader. */
  label: string
  value: string
  columns: readonly LayoutNotebaseColumn[]
  onChange: (value: string) => void
  skipLabel: string
}) {
  const items = [
    { value: SKIP, label: skipLabel },
    ...columns.map((column) => ({ value: column.id, label: column.name })),
  ]
  return (
    <Select<string> value={value} items={items} onValueChange={(next) => onChange(next ?? SKIP)}>
      <SelectTrigger
        aria-label={label}
        className={cn("w-full", value === SKIP && "border-dashed text-muted-foreground")}
      >
        <SelectValue />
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
  )
}

function NotebaseSelect({
  label,
  value,
  notebases,
  onChange,
}: {
  label: string
  value: string | null
  notebases: ReadonlyArray<{ id: string; name: string }>
  onChange: (id: string | null) => void
}) {
  return (
    <Select<string | null>
      value={value}
      items={notebases.map((notebase) => ({ value: notebase.id, label: notebase.name }))}
      onValueChange={onChange}
    >
      <SelectTrigger aria-label={label} className="w-full">
        <span className="flex min-w-0 items-center gap-1.5">
          <SaveDestinationIcon destination="notebase" />
          <SelectValue placeholder={tNotebase("tablePlaceholder")} />
        </span>
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {notebases.map((notebase) => (
            <SelectItem key={notebase.id} value={notebase.id}>
              {notebase.name}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

function SignInNotice() {
  return (
    <Alert>
      <AlertTitle>{tCalls("signInFirst")}</AlertTitle>
      <AlertDescription>{tNotebase("loginRequiredDescription")}</AlertDescription>
      <AlertAction>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => window.open(`${env.WXT_WEBSITE_URL}/log-in`, "_blank")}
        >
          {tNotebase("loginAction")}
        </Button>
      </AlertAction>
    </Alert>
  )
}

/** The Notebases, or one's fields, could not be read: said, with a way to ask again, not left as an empty select. */
function LoadFailedNotice({ onRetry }: { onRetry: () => void }) {
  return (
    <Alert>
      <AlertTitle>{tCalls("loadFailed")}</AlertTitle>
      <AlertAction>
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          {tCalls("retry")}
        </Button>
      </AlertAction>
    </Alert>
  )
}

function MappingRows({
  heading,
  rows,
  columns,
  onChange,
  skipLabel = tNotebase("skipFieldOption"),
}: {
  heading: string
  rows: ReadonlyArray<{ key: string; label: string; example: string; columnId: string }>
  columns: readonly LayoutNotebaseColumn[]
  onChange: (key: string, columnId: string) => void
  /** What leaving a row out is called: "don't save", unless nothing is saved here. */
  skipLabel?: string
}) {
  const grid = "grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2"
  return (
    <div className="space-y-2">
      <div className={cn(grid, "px-1 text-xs font-medium text-muted-foreground")}>
        <span>{heading}</span>
        <span className="w-4" />
        <span>{tCalls("notebaseField")}</span>
      </div>
      {rows.map((row) => (
        <div key={row.key} className={grid}>
          <span
            className={cn(
              "flex min-w-0 items-baseline gap-2 px-1 text-sm",
              row.columnId === SKIP && "text-muted-foreground",
            )}
          >
            {/* As wide as its name, up to most of the cell: a long name must not run under the select. */}
            <span dir="auto" className="max-w-[70%] shrink-0 truncate" title={row.label}>
              {row.label}
            </span>
            <span dir="auto" className="truncate text-xs text-muted-foreground">
              {row.example}
            </span>
          </span>
          <IconChevronsRight className="size-4 text-muted-foreground" />
          <ColumnSelect
            label={row.label}
            value={row.columnId}
            columns={columns}
            onChange={(columnId) => onChange(row.key, columnId)}
            skipLabel={skipLabel}
          />
        </div>
      ))}
    </div>
  )
}

const normalizeName = (name: string) => name.normalize("NFKC").trim().toLowerCase()

/** Each source's column: the one of the same name, each column used once; else not saved. */
function matchColumnsByName(
  sources: readonly Source[],
  columns: readonly LayoutNotebaseColumn[],
): Record<string, string> {
  const used = new Set<string>()
  return Object.fromEntries(
    sources.map((source) => {
      const column = columns.find(
        (candidate) =>
          !used.has(candidate.id) && normalizeName(candidate.name) === normalizeName(source.label),
      )
      if (column) used.add(column.id)
      return [source.key, column?.id ?? SKIP]
    }),
  )
}

/**
 * Picks a Notebase and its columns for a save trigger ("add"), or for a look
 * at what was saved before ("find"), and hands over the source that does it.
 */
export function LayoutCallDialog({
  mode,
  open,
  onOpenChange,
  outputSchema,
  sampleValues,
  group,
  onInsert,
}: {
  mode: "add" | "find"
  open: boolean
  onOpenChange: (open: boolean) => void
  outputSchema: Field[]
  /** The preview's sample answer, by field name: what a list holds is read from it. */
  sampleValues: Readonly<Record<string, string>>
  /** The group a list's triggers go in: one the layout does not have yet. */
  group: string
  onInsert: (source: string) => void
}) {
  const lists = useMemo(
    () =>
      outputSchema.flatMap((field) => {
        const items = sampleItems(sampleValues[field.name])
        return items ? [{ field, items }] : []
      }),
    [outputSchema, sampleValues],
  )
  const [what, setWhat] = useState<string>(() => lists[0]?.field.id ?? WHOLE)
  const [notebaseId, setNotebaseId] = useState<string | null>(null)
  // What the reader picked, by Notebase and source: a pick is for the columns
  // of one Notebase.
  const [picked, setPicked] = useState<Record<string, string>>({})
  const [markSaved, setMarkSaved] = useState(true)
  const [saveAll, setSaveAll] = useState(true)

  const notebaseIds = useMemo(() => (notebaseId ? [notebaseId] : []), [notebaseId])
  const notebases = useLayoutNotebases(notebaseIds, open)
  const columns = (notebaseId && notebases.columns.get(notebaseId)) || NO_COLUMNS
  const list = lists.find(({ field }) => field.id === what) ?? null

  const sources = useMemo<Source[]>(() => {
    if (list) {
      const [first = {}] = list.items
      return [
        ...Object.keys(first).map((key) => ({
          key,
          label: key,
          example: exampleText(first[key]),
          expression: itemExpression(key),
          itemKey: key,
        })),
        selectionSource(),
      ]
    }
    const fields = outputSchema.map((field) => ({
      key: field.id,
      label: field.name,
      example: isSelectionOutputField(field)
        ? tCalls("selectionExample")
        : (sampleValues[field.name] ?? ""),
      expression: formatFieldRef(field.name),
    }))
    return outputSchema.some(isSelectionOutputField) ? fields : [...fields, selectionSource()]
  }, [list, outputSchema, sampleValues])

  const mapping = useMemo(() => {
    const byName = matchColumnsByName(sources, columns)
    return Object.fromEntries(
      sources.map((source) => {
        const own = picked[`${notebaseId}\n${source.key}`]
        return [source.key, own ?? byName[source.key] ?? SKIP]
      }),
    )
  }, [sources, columns, picked, notebaseId])
  const setColumn = (key: string, columnId: string) =>
    setPicked((current) => ({ ...current, [`${notebaseId}\n${key}`]: columnId }))

  const saved = sources.filter((source) => mapping[source.key] !== SKIP)
  // What is looked up to tell what was saved before: the first thing saved
  // that an item, or the answer, holds; and what is shown of it: the next.
  const [lookedUp, shown] = saved.filter((source) => source.key !== SELECTION_SOURCE_KEY)
  const find =
    lookedUp && (mode === "find" || markSaved)
      ? {
          columnId: mapping[lookedUp.key]!,
          expression: lookedUp.expression,
          ...(lookedUp.itemKey && { itemKey: lookedUp.itemKey }),
          ...(shown && { showColumnId: mapping[shown.key]! }),
        }
      : null
  const shownName = shown && columns.find((column) => column.id === mapping[shown.key])?.name
  const canInsert = notebaseId !== null && (mode === "find" ? find !== null : saved.length > 0)

  const insert = () => {
    if (!notebaseId) return
    onInsert(
      buildNotebaseSnippet({
        notebaseId,
        listField: list?.field.name ?? null,
        itemKeys: list ? Object.keys(list.items[0] ?? {}) : [],
        columns: saved.map((source) => ({
          columnId: mapping[source.key]!,
          expression: source.expression,
        })),
        find,
        save: mode === "add",
        saveAll,
        group,
        savedBeforeLabel: tCalls("savedBeforeLabel"),
      }),
    )
    onOpenChange(false)
  }

  const whatItems = [
    ...lists.map(({ field }) => ({ value: field.id, label: tCalls("eachOf", [field.name]) })),
    { value: WHOLE, label: tCalls("wholeResult") },
  ]
  const whatTitle = tCalls(mode === "add" ? "saveWhat" : "findWhat")
  const whereTitle = tCalls(mode === "add" ? "toNotebase" : "inNotebase")

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{tCalls(mode === "add" ? "dialogAddTitle" : "dialogFindTitle")}</DialogTitle>
        </DialogHeader>
        {!notebases.isSignedIn ? (
          <SignInNotice />
        ) : (
          <FieldGroup className="gap-5">
            {notebases.loadFailed && <LoadFailedNotice onRetry={notebases.retry} />}
            <div className="grid grid-cols-2 gap-3">
              <Field className="gap-2">
                <FieldTitle>{whatTitle}</FieldTitle>
                <Select<string>
                  value={what}
                  items={whatItems}
                  onValueChange={(next) => setWhat(next ?? WHOLE)}
                >
                  <SelectTrigger aria-label={whatTitle} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {whatItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field className="gap-2">
                <FieldTitle>{whereTitle}</FieldTitle>
                <NotebaseSelect
                  label={whereTitle}
                  value={notebaseId}
                  notebases={notebases.list ?? []}
                  onChange={setNotebaseId}
                />
              </Field>
            </div>
            {notebases.list?.length === 0 && (
              <p className="text-sm text-muted-foreground">{tNotebase("emptyTitle")}</p>
            )}
            {notebaseId && (
              <Field className="gap-3">
                <div className="flex items-center justify-between gap-3">
                  <FieldTitle>{tCalls("mapping")}</FieldTitle>
                  <span className="text-xs text-muted-foreground">
                    {tCalls(mode === "add" ? "mappingSummary" : "findSummary", [
                      String(saved.length),
                      String(sources.length - saved.length),
                    ])}
                  </span>
                </div>
                <MappingRows
                  heading={tCalls(list ? "itemContent" : "resultContent")}
                  rows={sources.map((source) => ({
                    key: source.key,
                    label: source.label,
                    example: source.example,
                    columnId: mapping[source.key]!,
                  }))}
                  columns={columns}
                  onChange={setColumn}
                  {...(mode === "find" && { skipLabel: tCalls("notUsed") })}
                />
              </Field>
            )}
            {mode === "add" && (
              <div className="divide-y rounded-lg border">
                <Field orientation="horizontal" className="px-3 py-2.5">
                  <FieldContent className="gap-0.5">
                    <FieldTitle>{tCalls("markSaved")}</FieldTitle>
                    <FieldDescription className="text-xs">
                      {shownName
                        ? tCalls("markSavedDescription", [shownName])
                        : tCalls("markSavedPlain")}
                    </FieldDescription>
                  </FieldContent>
                  <Switch
                    aria-label={tCalls("markSaved")}
                    checked={markSaved}
                    onCheckedChange={setMarkSaved}
                  />
                </Field>
                {list && (
                  <Field orientation="horizontal" className="px-3 py-2.5">
                    <FieldContent className="gap-0.5">
                      <FieldTitle>{tCalls("saveAll")}</FieldTitle>
                      <FieldDescription className="text-xs">
                        {tCalls("saveAllDescription")}
                      </FieldDescription>
                    </FieldContent>
                    <Switch
                      aria-label={tCalls("saveAll")}
                      checked={saveAll}
                      onCheckedChange={setSaveAll}
                    />
                  </Field>
                )}
              </div>
            )}
          </FieldGroup>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {i18n.t("options.selectionToolbar.customActions.form.cancel")}
          </Button>
          <Button type="button" disabled={!canInsert} onClick={insert}>
            {tCalls("insert")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * For a layout written for a Notebase that is not the reader's (copied from
 * someone): picks one of theirs, and one of its columns for each column the
 * layout names, and hands over which id becomes which.
 */
export function LayoutRepickDialog({
  open,
  onOpenChange,
  ids,
  onApply,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Every place the layout spells the missing Notebase's id, or one of its columns'. */
  ids: readonly LayoutIdRef[]
  onApply: (replacements: Map<string, string>) => void
}) {
  const [notebaseId, setNotebaseId] = useState<string | null>(null)
  const [picked, setPicked] = useState<Record<string, string>>({})
  const notebaseIds = useMemo(() => (notebaseId ? [notebaseId] : []), [notebaseId])
  const notebases = useLayoutNotebases(notebaseIds, open)
  const columns = (notebaseId && notebases.columns.get(notebaseId)) || NO_COLUMNS

  // One row per column the layout names, by what it does with it.
  const rows = useMemo(() => {
    const byId = new Map<string, LayoutIdRef>()
    for (const ref of ids) {
      // What is saved into a column says more about it than that it is looked up.
      if (ref.role !== "notebase" && (!byId.has(ref.id) || ref.role === "field")) {
        byId.set(ref.id, ref)
      }
    }
    return [...byId.values()].map((ref) => ({
      key: ref.id,
      label: ref.valueText ?? tCalls(ref.role === "show" ? "showColumn" : "findColumn"),
      example: "",
      columnId: picked[`${notebaseId}\n${ref.id}`] ?? SKIP,
    }))
  }, [ids, picked, notebaseId])
  const oldNotebaseId = ids.find((ref) => ref.role === "notebase")?.id
  const complete = notebaseId !== null && rows.every((row) => row.columnId !== SKIP)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{tCalls("repickTitle")}</DialogTitle>
          <DialogDescription>{tCalls("repickDescription")}</DialogDescription>
        </DialogHeader>
        {!notebases.isSignedIn ? (
          <SignInNotice />
        ) : (
          <FieldGroup className="gap-5">
            {notebases.loadFailed && <LoadFailedNotice onRetry={notebases.retry} />}
            <Field className="gap-2">
              <FieldTitle>{tCalls("toNotebase")}</FieldTitle>
              <NotebaseSelect
                label={tCalls("toNotebase")}
                value={notebaseId}
                notebases={notebases.list ?? []}
                onChange={setNotebaseId}
              />
            </Field>
            {notebaseId && rows.length > 0 && (
              <MappingRows
                heading={tCalls("layoutContent")}
                rows={rows}
                columns={columns}
                onChange={(key, columnId) =>
                  setPicked((current) => ({ ...current, [`${notebaseId}\n${key}`]: columnId }))
                }
              />
            )}
          </FieldGroup>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {i18n.t("options.selectionToolbar.customActions.form.cancel")}
          </Button>
          <Button
            type="button"
            disabled={!complete}
            onClick={() => {
              if (!notebaseId) return
              onApply(
                new Map([
                  ...(oldNotebaseId ? ([[oldNotebaseId, notebaseId]] as const) : []),
                  ...rows.map((row) => [row.key, row.columnId] as const),
                ]),
              )
              onOpenChange(false)
            }}
          >
            {tCalls("apply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
