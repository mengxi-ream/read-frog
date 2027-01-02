import type { NotebaseGetSchemaOutput, NotebaseListOutput } from "@read-frog/api-contract"
import { useQueries, useQuery } from "@tanstack/react-query"
import { useMemo } from "react"
import { authClient } from "@/utils/auth/auth-client"
import { isSupportedNotebaseColumnConfig } from "@/utils/notebase/mapping"
import { orpc } from "@/utils/orpc/client"

export type LayoutNotebaseColumn = NotebaseGetSchemaOutput["notebaseColumns"][number]

export interface LayoutNotebases {
  isSignedIn: boolean
  /** The reader's Notebases; undefined until the list arrives. */
  list: NotebaseListOutput | undefined
  /**
   * The list, or the columns of a Notebase asked for, could not be read and
   * there is nothing to show in their place: `retry` asks again. A refresh
   * that fails leaves what was read before, and is not one of these.
   */
  loadFailed: boolean
  retry: () => void
  /** The columns a layout can save to or look up, by Notebase id, for the ids asked for. */
  columns: ReadonlyMap<string, LayoutNotebaseColumn[]>
  /** A name for each known id: the reader's Notebases, and the columns of those asked for. */
  names: ReadonlyMap<string, string>
  /** The ids asked for that are not among the reader's Notebases. Empty until the list arrives. */
  missing: ReadonlySet<string>
}

// Outside the hook: react-query hands back the same result while no schema
// changed only when `combine` is the same function.
const schemasOf = (
  results: Array<{
    data: NotebaseGetSchemaOutput | undefined
    isError: boolean
    refetch: () => unknown
  }>,
) => ({
  schemas: results.map((result) => result.data),
  unread: results.filter((result) => result.isError && result.data === undefined),
})

/**
 * The reader's Notebases, and the columns of the ones `notebaseIds` names: what
 * the layout editor needs to show ids as names, offer a column to pick, and
 * tell a Notebase that is not the reader's. Nothing is asked for while
 * `enabled` is false, or signed out.
 */
export function useLayoutNotebases(
  notebaseIds: readonly string[],
  enabled = true,
): LayoutNotebases {
  const { data: session } = authClient.useSession()
  const isSignedIn = !!session?.user
  const {
    data: list,
    isError: isListError,
    refetch: refetchList,
  } = useQuery(
    orpc.notebase.list.queryOptions({
      input: {},
      enabled: enabled && isSignedIn,
      staleTime: 60_000,
      meta: { suppressToast: true },
    }),
  )
  const owned = useMemo(
    () => notebaseIds.filter((id) => list?.some((notebase) => notebase.id === id)),
    [notebaseIds, list],
  )
  const { schemas, unread } = useQueries({
    queries: owned.map((id) =>
      orpc.notebase.getSchema.queryOptions({
        input: { id },
        enabled: enabled && isSignedIn,
        staleTime: 60_000,
        retry: false,
        meta: { suppressToast: true },
      }),
    ),
    combine: schemasOf,
  })

  return useMemo(() => {
    const names = new Map<string, string>()
    const columns = new Map<string, LayoutNotebaseColumn[]>()
    for (const notebase of list ?? []) names.set(notebase.id, notebase.name)
    for (const schema of schemas) {
      if (!schema) continue
      columns.set(
        schema.id,
        schema.notebaseColumns.filter((column) => isSupportedNotebaseColumnConfig(column.config)),
      )
      for (const column of schema.notebaseColumns) names.set(column.id, column.name)
    }
    const missing = new Set(
      list ? notebaseIds.filter((id) => !list.some((notebase) => notebase.id === id)) : [],
    )
    const isListUnread = isListError && list === undefined
    const retry = () => {
      if (isListUnread) void refetchList()
      for (const query of unread) void query.refetch()
    }
    const loadFailed = isListUnread || unread.length > 0
    return { isSignedIn, list, loadFailed, retry, columns, names, missing }
  }, [isSignedIn, list, isListError, refetchList, notebaseIds, schemas, unread])
}
