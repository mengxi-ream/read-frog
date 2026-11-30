import { z } from "zod"

export const floatingButtonSides = ["left", "right"] as const
export type FloatingButtonSide = (typeof floatingButtonSides)[number]
export const floatingButtonSideSchema = z.enum(floatingButtonSides)

export const floatingButtonClickActions = ["panel", "translate"] as const
export type FloatingButtonClickAction = (typeof floatingButtonClickActions)[number]
export const floatingButtonClickActionSchema = z.enum(floatingButtonClickActions)

export const floatingButtonSchema = z.object({
  // Simple mode's switch: off, the feature is as if it were not installed.
  enabled: z.boolean(),
  // Whether the button shows on web pages, which its × menu and its options page
  // switch. Hidden, the feature stays on. `.default()` lets a config stored
  // before v135 parse in UI contexts that load ahead of the background migration.
  visible: z.boolean().default(true),
  position: z.number().min(0).max(1),
  side: floatingButtonSideSchema,
  disabledFloatingButtonPatterns: z.array(z.string()),
  clickAction: floatingButtonClickActionSchema,
  locked: z.boolean(),
})

export type FloatingButtonConfig = z.infer<typeof floatingButtonSchema>
