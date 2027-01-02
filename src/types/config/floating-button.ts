import { z } from "zod"

export const floatingButtonSides = ["left", "right"] as const
export type FloatingButtonSide = (typeof floatingButtonSides)[number]
export const floatingButtonSideSchema = z.enum(floatingButtonSides)

export const floatingButtonClickActions = ["panel", "translate"] as const
export type FloatingButtonClickAction = (typeof floatingButtonClickActions)[number]
export const floatingButtonClickActionSchema = z.enum(floatingButtonClickActions)

// The tools the floating button can show above the frog, in the order a new
// install shows them. Stored lists hold plain strings: a tool a newer build
// adds must not make this build's parse fail (see floating-button-tools.ts).
export const FLOATING_BUTTON_TOOL_IDS = [
  "sidePanel",
  "difficultWords",
  "translate",
  "imageTranslation",
] as const
export type FloatingButtonToolId = (typeof FLOATING_BUTTON_TOOL_IDS)[number]

export const floatingButtonSchema = z.object({
  // Simple mode's switch: off, the feature is as if it were not installed.
  enabled: z.boolean(),
  // Whether the button shows on web pages, which its × menu and its options page
  // switch. Hidden, the feature stays on. On a phone, only what the phone's own
  // answer starts from (utils/control-visibility.ts). `.default()` lets a config stored
  // before v135 parse in UI contexts that load ahead of the background migration.
  visible: z.boolean().default(true),
  position: z.number().min(0).max(1),
  side: floatingButtonSideSchema,
  disabledFloatingButtonPatterns: z.array(z.string()),
  clickAction: floatingButtonClickActionSchema,
  // Whether the button stays out instead of hiding at the edge. A phone keeps its own answer and
  // doesn't read this one (utils/control-visibility.ts).
  locked: z.boolean(),
  // The tools' order above the frog, and the ones taken off it, which the
  // Toolkit panel sets. `.default()` lets a config stored before they existed
  // parse in UI contexts as it is.
  order: z.array(z.string()).default([...FLOATING_BUTTON_TOOL_IDS]),
  unpinned: z.array(z.string()).default([]),
})

export type FloatingButtonConfig = z.infer<typeof floatingButtonSchema>
