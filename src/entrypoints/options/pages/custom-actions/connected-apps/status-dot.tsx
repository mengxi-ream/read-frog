import { cn } from "@/utils/styles/utils"

/**
 * The dot beside a status, as the API providers page has it: green when all is
 * well, orange when something needs the reader. The words beside it say which.
 */
export function StatusDot({ tone }: { tone: "success" | "warning" }) {
  return (
    <span
      className={cn(
        "size-2 shrink-0 rounded-full",
        tone === "success" ? "bg-success" : "bg-warning",
      )}
    />
  )
}
