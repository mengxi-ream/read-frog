import type { LayoutNotebases } from "./use-layout-notebases"
import type { LayoutCallUsage, LayoutCallUse } from "@/utils/layout-calls/usage"
import { languageTagSchema } from "@read-frog/definitions"
import {
  IconAlertTriangle,
  IconBookmarkPlus,
  IconDatabaseSearch,
  IconGauge,
} from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { useState } from "react"
import { SaveDestinationIcon } from "@/components/connected-app-icon"
import { Button } from "@/components/ui/base-ui/button"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { findSelectionToolbarAction } from "@/utils/custom-actions"
import { getLanguageName } from "@/utils/language-labels"
import { cn } from "@/utils/styles/utils"
import { LayoutRepickDialog, tCalls } from "./layout-call-dialog"

function Chip({
  icon,
  children,
  warning = false,
}: {
  icon: React.ReactNode
  children: React.ReactNode
  warning?: boolean
}) {
  return (
    <span
      className={cn(
        "inline-flex min-h-6 max-w-full items-center gap-1 rounded-md border px-2 text-xs [&>svg]:size-3.5",
        warning && "border-warning text-warning",
      )}
    >
      {icon}
      {children}
    </span>
  )
}

const COMPUTED_TEXT = { query: "useComputedRead", mutation: "useComputedSave" } as const

/** What the layout does with a Notebase that is not the reader's. */
function missingText(uses: readonly LayoutCallUse[], notebaseId: string): string {
  const fns = new Set(
    uses.flatMap((use) => ("notebase" in use && use.notebase === notebaseId ? [use.fn] : [])),
  )
  if (!fns.has("notebase.add")) return tCalls("notebaseMissingRead")
  return tCalls(fns.has("notebase.find") ? "notebaseMissing" : "notebaseMissingSave")
}

/**
 * What the layout will do, under its editor: what it reads once the answer is
 * done, and where a press saves. A layout copied from someone else shows it
 * at a glance. A Notebase that is not the reader's is marked, with a way to
 * pick one of theirs: until then its triggers save nowhere. A function the
 * layout names by computing cannot be listed, and is warned of instead.
 */
export function LayoutCallUsageList({
  usage,
  notebases,
  onReplaceIds,
}: {
  usage: LayoutCallUsage
  notebases: LayoutNotebases
  /** Rewrites the layout with some ids swapped for others (old id to new). */
  onReplaceIds: (replacements: Map<string, string>, notebaseId: string) => void
}) {
  const selectionToolbar = useAtomValue(configFieldsAtomMap.selectionToolbar)
  const [repicking, setRepicking] = useState<string | null>(null)
  if (usage.uses.length === 0 && usage.computed.length === 0) return null

  // Until the names arrive, and for an id the layout computes.
  const nameOf = (id: string | null) => (id && notebases.names.get(id)) || "..."
  const size = "size-3.5"

  const chip = (use: LayoutCallUse): React.ReactNode => {
    switch (use.fn) {
      case "vocab.profile": {
        const lang = languageTagSchema.safeParse(use.lang)
        return (
          <Chip icon={<IconGauge />}>
            {tCalls("useLevel", [lang.success ? getLanguageName(lang.data) : (use.lang ?? "")])}
          </Chip>
        )
      }
      case "notebase.find":
        return (
          <Chip icon={<IconDatabaseSearch />}>
            {use.show
              ? tCalls("useFind", [nameOf(use.notebase), nameOf(use.show)])
              : tCalls("useFindPlain", [nameOf(use.notebase)])}
          </Chip>
        )
      case "notebase.add":
        return (
          <Chip icon={<SaveDestinationIcon destination="notebase" className={size} />}>
            {tCalls("useAdd", [nameOf(use.notebase)])}
          </Chip>
        )
      case "action.save": {
        const action = use.action
          ? findSelectionToolbarAction(selectionToolbar, use.action)
          : undefined
        return (
          <Chip icon={<IconBookmarkPlus />}>
            {tCalls("useFollow", [action?.name ?? use.action ?? ""])}
          </Chip>
        )
      }
      case "anki.add":
        return (
          <Chip icon={<SaveDestinationIcon destination="anki" className={size} />}>
            {tCalls("useAnki", [use.deck ?? ""])}
          </Chip>
        )
      default:
        return (
          <Chip icon={<SaveDestinationIcon destination="maimemo" className={size} />}>
            {tCalls("useMaimemo")}
          </Chip>
        )
    }
  }

  const usesMissing = (use: LayoutCallUse) =>
    (use.fn === "notebase.find" || use.fn === "notebase.add") &&
    use.notebase !== null &&
    notebases.missing.has(use.notebase)

  return (
    <div className="flex flex-wrap items-center gap-1.5" data-slot="layout-call-usage">
      <span className="text-xs text-muted-foreground">{tCalls("uses")}</span>
      {usage.uses
        .filter((use) => !usesMissing(use))
        .map((use) => (
          <span key={JSON.stringify(use)} className="contents">
            {chip(use)}
          </span>
        ))}
      {[...notebases.missing].map((notebaseId) => (
        <Chip
          key={notebaseId}
          warning
          icon={<SaveDestinationIcon destination="notebase" className={size} />}
        >
          {missingText(usage.uses, notebaseId)}
          <Button
            type="button"
            size="xs"
            variant="link"
            className="h-5 px-1"
            onClick={() => setRepicking(notebaseId)}
          >
            {tCalls("pickAgain")}
          </Button>
        </Chip>
      ))}
      {usage.computed.map((kind) => (
        <Chip key={kind} warning icon={<IconAlertTriangle />}>
          {tCalls(COMPUTED_TEXT[kind])}
        </Chip>
      ))}
      {repicking && (
        <LayoutRepickDialog
          open
          onOpenChange={(open) => {
            if (!open) setRepicking(null)
          }}
          ids={usage.ids.filter((ref) => ref.id === repicking || ref.notebaseId === repicking)}
          onApply={(replacements) => onReplaceIds(replacements, repicking)}
        />
      )}
    </div>
  )
}
