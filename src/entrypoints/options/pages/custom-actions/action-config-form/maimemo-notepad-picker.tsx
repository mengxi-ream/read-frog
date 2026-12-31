import type { ActionMaimemoSettings } from "@/types/config/connected-apps"
import type { MaimemoNotepadOption } from "@/utils/connected-apps/types"
import { useState } from "react"
import { Button } from "@/components/ui/base-ui/button"
import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
} from "@/components/ui/base-ui/combobox"
import { ConnectedAppRequestError } from "@/utils/connected-apps/types"
import { getUiLocale, i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import {
  getDefaultMaimemoNotepadTitle,
  useCreateMaimemoNotepad,
  useMaimemoNotepads,
} from "../connected-apps/use-connected-apps"
import { t } from "./save-to-settings"

type NotepadItem = ({ kind: "notepad" } & MaimemoNotepadOption) | { kind: "create"; title: string }

/**
 * Why Maimemo couldn't list or make notepads. Only an unreachable Maimemo is
 * "can't reach": a refused request gets Maimemo's own words, so the line
 * doesn't contradict the "Connected" the Connected apps card shows.
 */
function maimemoProblem(error: unknown, refusedKey: "notepadsRefused" | "createFailed"): string {
  const failure = error instanceof ConnectedAppRequestError ? error.error : null
  if (failure?.reason === "notepad_limit") return i18n.t("connectedApps.maimemoNotepadLimit")
  if (failure?.kind === "needs_setup") return t("maimemo.connectFirst")
  if (failure?.kind === "rejected") {
    return t(`maimemo.${refusedKey}`, [
      failure.message ?? failure.code ?? String(failure.status ?? failure.reason),
    ])
  }
  return t("maimemo.offline")
}

function formatMadeOn(createdAt: string | null): string | null {
  const date = createdAt ? new Date(createdAt) : null
  if (!date || Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat(getUiLocale(), { dateStyle: "medium" }).format(date)
}

/** A notepad in the list, with the day it was made: what tells two of one title apart. */
function NotepadRow({ title, createdAt }: { title: string; createdAt: string | null }) {
  const madeOn = formatMadeOn(createdAt)
  return (
    <span className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
      <span className="truncate">{title}</span>
      {madeOn && (
        <span className="shrink-0 text-xs text-muted-foreground">
          {t("maimemo.notepadCreatedOn", [madeOn])}
        </span>
      )}
    </span>
  )
}

/**
 * The notepad the action saves to, picked from the connected Maimemo account
 * or made from a title the reader types. The pick is kept by its id.
 */
export function MaimemoNotepadPicker({
  maimemo,
  onChange,
}: {
  maimemo: ActionMaimemoSettings
  onChange: (maimemo: ActionMaimemoSettings) => void
}) {
  const notepads = useMaimemoNotepads(true)
  const createNotepad = useCreateMaimemoNotepad()
  const [query, setQuery] = useState("")
  const [creating, setCreating] = useState<string | null>(null)
  const [createProblem, setCreateProblem] = useState<string | null>(null)

  const fetched = notepads.data ?? []
  const pickedId = maimemo.notepadId
  const pickedListed = fetched.some((notepad) => notepad.id === pickedId)
  const listed: NotepadItem[] = fetched.map((notepad) => ({ kind: "notepad", ...notepad }))
  // The picked notepad by its last-seen title, while the list doesn't have it.
  if (pickedId && !pickedListed) {
    listed.unshift({ kind: "notepad", id: pickedId, title: maimemo.notepadTitle, createdAt: null })
  }
  // What "make" offers: the title typed, or with none typed Read Frog's,
  // so an account without that notepad gets it in one click.
  const offered = query.trim() || (notepads.isSuccess ? getDefaultMaimemoNotepadTitle() : "")
  const items: NotepadItem[] =
    offered && !fetched.some((notepad) => notepad.title === offered)
      ? [{ kind: "create", title: offered }, ...listed]
      : listed
  const picked = listed.find((item) => item.kind === "notepad" && item.id === pickedId) ?? null
  const missing = notepads.isSuccess && pickedId !== undefined && !pickedListed

  const pick = async (item: NotepadItem | null) => {
    if (!item) return
    setCreateProblem(null)
    if (item.kind === "notepad") {
      onChange({ ...maimemo, notepadId: item.id, notepadTitle: item.title })
      return
    }
    setCreating(item.title)
    try {
      const made = await createNotepad(item.title)
      onChange({ ...maimemo, notepadId: made.id, notepadTitle: made.title })
    } catch (error) {
      setCreateProblem(maimemoProblem(error, "createFailed"))
    } finally {
      setCreating(null)
    }
  }

  const problem = createProblem
    ? createProblem
    : notepads.isError
      ? maimemoProblem(notepads.error, "notepadsRefused")
      : !pickedId
        ? t("maimemo.noNotepad")
        : missing
          ? t("maimemo.notepadMissing", [maimemo.notepadTitle])
          : null

  return (
    <div className="flex flex-col gap-1.5">
      <Combobox<NotepadItem>
        value={picked}
        onValueChange={(item) => void pick(item)}
        items={items}
        inputValue={query}
        onInputValueChange={setQuery}
        filter={(item, search) =>
          item.kind === "create" || item.title.toLowerCase().includes(search.trim().toLowerCase())
        }
        itemToStringLabel={(item) => item?.title ?? ""}
        itemToStringValue={(item) =>
          !item ? "" : item.kind === "notepad" ? item.id : `create:${item.title}`
        }
        isItemEqualToValue={(item, value) =>
          item?.kind === "notepad" && value?.kind === "notepad" && item.id === value.id
        }
        autoHighlight
      >
        <ComboboxTrigger
          render={
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={creating !== null}
              aria-label={t("maimemo.notepad")}
              className={cn(
                "w-full min-w-0 justify-between text-sm font-normal",
                (!pickedId || missing) && "border-warning text-warning",
              )}
            />
          }
        >
          <ComboboxValue placeholder={t("maimemo.pickNotepadPlaceholder")}>
            {(item: NotepadItem | null) => (
              <span className="block min-w-0 truncate">
                {creating ?? item?.title ?? t("maimemo.pickNotepadPlaceholder")}
              </span>
            )}
          </ComboboxValue>
        </ComboboxTrigger>
        <ComboboxContent className="max-h-80 !min-w-[calc(max(var(--anchor-width),16rem)/var(--touch-scale,1))]">
          <ComboboxInput showTrigger={false} placeholder={t("maimemo.notepadPlaceholder")} />
          <ComboboxList>
            {(item: NotepadItem) =>
              item.kind === "create" ? (
                <ComboboxItem key={`create:${item.title}`} value={item}>
                  <span className="truncate">{t("maimemo.createNotepad", [item.title])}</span>
                </ComboboxItem>
              ) : (
                <ComboboxItem key={item.id} value={item}>
                  <NotepadRow title={item.title} createdAt={item.createdAt} />
                </ComboboxItem>
              )
            }
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {problem && <p className="text-xs text-warning">{problem}</p>}
    </div>
  )
}
