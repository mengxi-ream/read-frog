import { cn } from "@/utils/styles/utils"

const TONE_CLASS = {
  success: "bg-success",
  warning: "bg-warning",
  muted: "bg-muted-foreground/50",
} as const

/**
 * The dot beside a status, as the API providers page has it: green when all is
 * well, orange when something needs the reader, grey for a state that is no
 * fault, such as Anki being closed. The words beside it say which.
 */
export function StatusDot({ tone }: { tone: keyof typeof TONE_CLASS }) {
  return <span className={cn("size-2 shrink-0 rounded-full", TONE_CLASS[tone])} />
}
