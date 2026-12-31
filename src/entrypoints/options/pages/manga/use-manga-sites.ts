import type { MangaSiteGroup } from "./site-list"
import { useMemo } from "react"
import { useActiveBuiltInSiteRules } from "../advanced/site-rules/use-active-built-in-rules"
import { listMangaSites } from "./site-list"

/** The sites manga is translated on now, by language. */
export function useMangaSites(): MangaSiteGroup[] {
  const rules = useActiveBuiltInSiteRules()
  return useMemo(() => listMangaSites(rules), [rules])
}
