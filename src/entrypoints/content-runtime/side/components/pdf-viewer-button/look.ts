import type { CSSProperties } from "react"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { cn } from "@/utils/styles/utils"

// The button's look, shared with the options page's preview of it
// (options/pages/pdf/pdf-preview.tsx). The options page imports this file and
// nothing else of the content runtime.

/**
 * The primary button's bevel and press with a deeper drop, since it floats
 * over the viewer rather than sitting on a page.
 */
export const PDF_VIEWER_BUTTON_STYLE = {
  "--btn-bevel": "var(--rf-primary-bevel), 0 4px 14px -2px rgb(0 0 0 / 28%)",
  "--btn-press": "var(--rf-primary-press), 0 2px 6px -2px rgb(0 0 0 / 28%)",
} as CSSProperties

/** The primary button as a pill, with its hover, pressed and focus states. */
export const PDF_VIEWER_BUTTON_CLASS_NAME = cn(
  buttonVariants(),
  "h-[34px] gap-[7px] rounded-full pr-3.5 pl-2 font-sans text-[13px] leading-none font-semibold",
)

/** The × that hides it until the page reloads, as the selection toolbar's close button looks. */
export const PDF_VIEWER_BUTTON_CLOSE_CLASS_NAME =
  "absolute -top-1 -right-1 rounded-full border border-border bg-neutral-100 dark:bg-neutral-900"
export const PDF_VIEWER_BUTTON_CLOSE_ICON_CLASS_NAME =
  "h-3 w-3 text-neutral-400 dark:text-neutral-600"
