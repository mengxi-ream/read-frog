import type { ReactNode } from "react"

/** A tool's name, and the actions that apply to the whole tool. As tall as the rail's top row. */
export function SidePanelToolHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 pr-1.5 pl-4">
      <h1 className="truncate text-base font-semibold">{title}</h1>
      {actions && <div className="flex shrink-0 items-center gap-0.5">{actions}</div>}
    </div>
  )
}
