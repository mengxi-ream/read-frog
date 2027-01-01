import type { orpc } from "@/utils/orpc/client"
import { createTanstackQueryUtils } from "@orpc/tanstack-query"

type Orpc = typeof orpc

// For a test that replaces "@/utils/orpc/client": the procedures the layout
// queries are kept under (queries.ts), with their real query keys. The test
// spreads this into the `orpc` it gives.
const utils = createTanstackQueryUtils({
  notebase: { list: () => {} },
  notebaseRow: { lookup: () => {} },
  vocab: { profiles: () => {} },
} as never) as Orpc

export const LAYOUT_QUERY_ORPC = {
  notebaseRow: { lookup: utils.notebaseRow.lookup },
  vocab: { profiles: utils.vocab.profiles },
}

/** The Notebase list with its real keys, for a test that answers it itself (`queryFn`). */
export const NOTEBASE_LIST_ORPC = utils.notebase.list
