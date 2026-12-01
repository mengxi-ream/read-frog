import type { CSSProperties } from "react"

// The button's look, shared with the options page's preview of it
// (options/pages/pdf/pdf-preview.tsx). Constants only: the options page
// imports this file and nothing else of the content runtime.

/**
 * The brand lemon whatever the theme, with the brand button's bevel and a
 * deeper drop, since it floats over the viewer rather than sitting on a page.
 */
export const PDF_VIEWER_BUTTON_STYLE = {
  "--pdf-button-shadow": [
    "inset 0 1px 0 oklch(1 0 0 / 55%)",
    "inset 0 6px 10px -5px oklch(1 0 0 / 32%)",
    "inset 0 -4px 7px -2px color-mix(in oklab, var(--rf-lemon-600) 35%, transparent)",
    "0 0 0 1px color-mix(in oklab, var(--rf-lemon-600) 40%, transparent)",
    "0 4px 14px -2px rgb(0 0 0 / 28%)",
  ].join(", "),
  "--pdf-button-press": [
    "inset 0 1px 3px color-mix(in oklab, var(--rf-lemon-650) 40%, transparent)",
    "0 0 0 1px color-mix(in oklab, var(--rf-lemon-600) 40%, transparent)",
    "0 2px 6px -2px rgb(0 0 0 / 28%)",
  ].join(", "),
} as CSSProperties

/** At rest; the button adds its hover, pressed and focus states. */
export const PDF_VIEWER_BUTTON_CLASS_NAME =
  "flex h-[34px] items-center gap-[7px] rounded-full border-0 bg-(--rf-lemon-450) pr-3.5 pl-2 font-sans text-[13px] leading-none font-semibold whitespace-nowrap text-neutral-900 shadow-(--pdf-button-shadow) select-none"

/** The × that hides it until the page reloads, as the selection toolbar's close button looks. */
export const PDF_VIEWER_BUTTON_CLOSE_CLASS_NAME =
  "absolute -top-1 -right-1 rounded-full border border-border bg-neutral-100 dark:bg-neutral-900"
export const PDF_VIEWER_BUTTON_CLOSE_ICON_CLASS_NAME =
  "h-3 w-3 text-neutral-400 dark:text-neutral-600"
