import type { CustomActionFunctionName } from "@/utils/layout-host/functions"
import { LAYOUT_CALL_FILTERS } from "@read-frog/layout-engine/contract"
import { analyzeLayout } from "@read-frog/layout-engine/editor"
import { CUSTOM_ACTION_FUNCTIONS } from "@/utils/layout-host/functions"

// What a layout's source says it will do, read without running it: which
// functions it calls with which places, and where it spells a Notebase's id or
// one of its columns'. The layout editor lists the first (a layout copied from
// someone else shows what it reads and where it saves), draws the second as
// names, and rewrites them when the reader picks a Notebase of their own.
//
// Only what the source names in a quoted string is known here; an id a layout
// computes is not, and a function it names by computing is only known to be
// called (`computed`).

/** One use of a function. Null: the layout computes the argument. */
export type LayoutCallUse =
  | { fn: "vocab.profile"; lang: string | null }
  | { fn: "notebase.find"; notebase: string | null; column: string | null; show: string | null }
  | { fn: "notebase.add"; notebase: string | null }
  | { fn: "action.save"; action: string | null; to: string | null }
  | { fn: "anki.add"; deck: string | null; type: string | null }
  | { fn: "maimemo.add"; notepad: string | null }

/** A place in the source that spells an id, without the quotes around it. */
export interface LayoutIdRef {
  id: string
  from: number
  to: number
  /**
   * What the id is of: a Notebase; or one of a Notebase's columns, which the
   * layout looks values up in ("find"), shows ("show") or saves into
   * ("field").
   */
  role: "notebase" | "find" | "show" | "field"
  /** A column's Notebase; null when the layout computes it. */
  notebaseId: string | null
  /** For a "field": what the layout saves into the column, as written (`item.word`). */
  valueText?: string
}

export interface LayoutCallUsage {
  /** Each distinct use, in the order the source has them. */
  uses: LayoutCallUse[]
  ids: LayoutIdRef[]
  /**
   * What the layout calls by a function name it computes. Which function is
   * only known as the card is drawn, so what it reads (a "query") or where a
   * press saves (a "mutation") cannot be listed: the reader is told that much.
   */
  computed: Array<"query" | "mutation">
}

const NO_USAGE: LayoutCallUsage = { uses: [], ids: [], computed: [] }

export function analyzeLayoutCallUsage(source: string): LayoutCallUsage {
  const analysis = analyzeLayout(source)
  if (analysis.parseError || analysis.calls.length === 0) return NO_USAGE

  const uses = new Map<string, LayoutCallUse>()
  const ids: LayoutIdRef[] = []
  const computed = new Set<"query" | "mutation">()
  for (const call of analysis.calls) {
    if (call.name === null) {
      computed.add(LAYOUT_CALL_FILTERS[call.filter])
      continue
    }
    const fn = call.name.value as CustomActionFunctionName
    // A call that does nothing is the linter's to report, not a use.
    if (
      !Object.hasOwn(CUSTOM_ACTION_FUNCTIONS, fn) ||
      CUSTOM_ACTION_FUNCTIONS[fn].kind !== LAYOUT_CALL_FILTERS[call.filter]
    ) {
      continue
    }
    const literal = (name: string) =>
      call.args.find((arg) => arg.name === name)?.literal?.value ?? null
    const refArgument = (name: string, role: LayoutIdRef["role"], notebaseId: string | null) => {
      const value = call.args.find((arg) => arg.name === name)?.literal
      if (value) ids.push({ id: value.value, from: value.from, to: value.to, role, notebaseId })
    }

    let use: LayoutCallUse
    switch (fn) {
      case "vocab.profile":
        use = { fn, lang: literal("lang") }
        break
      case "notebase.find": {
        const notebase = literal("notebase")
        use = { fn, notebase, column: literal("column"), show: literal("show") }
        refArgument("notebase", "notebase", null)
        refArgument("column", "find", notebase)
        refArgument("show", "show", notebase)
        break
      }
      case "notebase.add": {
        const notebase = literal("notebase")
        use = { fn, notebase }
        refArgument("notebase", "notebase", null)
        for (const arg of call.args) {
          if (arg.name === "notebase") continue
          const quoted = arg.to - arg.from - arg.name.length === 2
          ids.push({
            id: arg.name,
            from: arg.from + (quoted ? 1 : 0),
            to: arg.to - (quoted ? 1 : 0),
            role: "field",
            notebaseId: notebase,
            valueText: source.slice(arg.valueFrom, arg.valueTo),
          })
        }
        break
      }
      case "action.save":
        use = { fn, action: literal("action"), to: literal("to") }
        break
      case "anki.add":
        use = { fn, deck: literal("deck"), type: literal("type") }
        break
      default:
        use = { fn, notepad: literal("notepad") }
    }
    uses.set(JSON.stringify(use), use)
  }
  return {
    uses: [...uses.values()],
    ids: ids.toSorted((a, b) => a.from - b.from),
    computed: [...computed],
  }
}

/**
 * The source with ids swapped for others (`replacements`: old id to new),
 * wherever `ids` say one is spelled: how a layout written for someone else's
 * Notebase comes to use the reader's.
 */
export function replaceLayoutIds(
  source: string,
  ids: readonly LayoutIdRef[],
  replacements: ReadonlyMap<string, string>,
): string {
  let next = source
  for (const ref of ids.toSorted((a, b) => b.from - a.from)) {
    const replacement = replacements.get(ref.id)
    if (replacement !== undefined) {
      next = next.slice(0, ref.from) + replacement + next.slice(ref.to)
    }
  }
  return next
}
