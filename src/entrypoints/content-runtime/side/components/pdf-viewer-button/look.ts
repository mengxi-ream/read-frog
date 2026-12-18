import type { CSSProperties } from "react"
import { cn } from "@/utils/styles/utils"

/**
 * One pill for both halves, painted as the primary button: its fill and edge,
 * and its bevel in an overlay on top, so a hovered or pressed half keeps it.
 * Painting it once leaves nothing of the page showing at the seam, as two
 * buttons side by side would. Its shadow drops deeper than the button's own,
 * since it floats over the viewer rather than sitting on a page.
 */
export const PDF_VIEWER_BUTTON_CLASS_NAME = cn(
  "relative flex h-[34px] items-stretch rounded-full border border-(--rf-primary-edge) bg-(--rf-primary) bg-clip-border text-primary-foreground",
  "after:pointer-events-none after:absolute after:-inset-px after:rounded-full after:shadow-(--rf-primary-bevel)",
)
export const PDF_VIEWER_BUTTON_STYLE = {
  boxShadow: "0 4px 14px -2px rgb(0 0 0 / 28%)",
} as CSSProperties

/**
 * Each half: clear, taking the primary button's hover and pressed fills. A keyboard focus adds a
 * ring inside the half, in the full ring colour: a ring outside would run into the other half, and
 * at half strength it is too faint on the dark pill.
 */
export const PDF_VIEWER_BUTTON_HALF_CLASS_NAME = cn(
  "inline-flex items-center gap-[7px] font-sans text-[13px] leading-none font-semibold whitespace-nowrap outline-none select-none",
  "transition-colors hover:bg-(--rf-primary-hover) focus-visible:bg-(--rf-primary-hover) active:bg-(--rf-primary-active)",
  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
)
export const PDF_VIEWER_BUTTON_TRANSLATE_CLASS_NAME = "rounded-l-full pr-3 pl-2"
export const PDF_VIEWER_BUTTON_READ_CLASS_NAME = "rounded-r-full pr-3.5 pl-3"

/** The line between the halves, top to bottom. */
export const PDF_VIEWER_BUTTON_DIVIDER_CLASS_NAME =
  "w-px shrink-0 self-stretch bg-primary-foreground/20"

/** The × that hides it until the page reloads, as the selection toolbar's close button looks. */
export const PDF_VIEWER_BUTTON_CLOSE_CLASS_NAME =
  "absolute -top-1 -right-1 z-10 rounded-full border border-border bg-neutral-100 dark:bg-neutral-900"
export const PDF_VIEWER_BUTTON_CLOSE_ICON_CLASS_NAME =
  "h-3 w-3 text-neutral-400 dark:text-neutral-600"
