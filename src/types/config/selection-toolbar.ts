import { HostedAiOutputFieldTypeSchema } from "@read-frog/api-contract"
import {
  DEFAULT_BUILT_IN_AI_PROVIDER_ID,
  LEGACY_BUILT_IN_AI_PROVIDER_ID,
  storedProviderIdSchema,
} from "@read-frog/providers"
import { z } from "zod"
import { isBuiltInActionId } from "@/utils/constants/custom-action"
import {
  actionAnkiSettingsSchema,
  actionMaimemoSettingsSchema,
  saveDestinationSchema,
} from "./connected-apps"
import { storedLanguageTagSchema } from "./language-tag"
import { shortcutSchema } from "./shortcut"

// Upper bound (UTF-16 code units) of a custom action's HTML layout. NEVER lower
// it: an older build that reads a config holding a longer layout drops that
// layout as it repairs the config (`parseConfig`), and its next write saves the
// action without it. Raising it is fine only together with a
// CONFIG_SCHEMA_VERSION bump, so older builds refuse the newer config instead of
// choking on it.
export const MAX_CUSTOM_ACTION_LAYOUT_LENGTH = 32768

// Upper bound (UTF-16 code units) of each text in a custom action's sample
// data. NEVER lower it, for the reason given above.
export const MAX_CUSTOM_ACTION_SAMPLE_TEXT_LENGTH = 32768

// Which side of the selection the toolbar opens on. "followDirection" is the
// side the drag ended on: below for a drag downward or along one line, above
// for one upward. "above" and "below" pin it to that side of the selection,
// and move it to the other side only when the chosen one has no room. A phone
// doesn't read it (getPhoneToolbarPosition).
export const selectionToolbarPlacements = ["followDirection", "above", "below"] as const
export type SelectionToolbarPlacement = (typeof selectionToolbarPlacements)[number]
export const selectionToolbarPlacementSchema = z.enum(selectionToolbarPlacements)

// The contract's field-type enum is the source of truth: these values ride the
// wire to hostedAi.customAction unchanged. Only the enum is shared — length
// caps and strictness stay hosted-only so BYOK actions are not constrained.
export const selectionToolbarCustomActionOutputTypeSchema = HostedAiOutputFieldTypeSchema

export const selectionToolbarCustomActionOutputFieldSchema = z.object({
  id: z.string().nonempty(),
  name: z.string().trim().min(1),
  type: selectionToolbarCustomActionOutputTypeSchema,
  description: z.string(),
  // Where the value comes from: the model, unless this is "selection", the
  // text the reader selected, which then rides along with the answer (so
  // "save to notebase" keeps it next to what the model wrote about it). A
  // selection field is never asked of the model; it is always text. Added in
  // v111, which older builds refuse rather than drop it and turn the field
  // into one the model writes.
  source: z.literal("selection").optional(),
})

// What the layout preview renders an action's result with: the text the
// reader selected, the language the answer is written for, and each output
// field's value by field id (an id survives a rename). Values are text, the
// way a model answers; the layout scope converts a number field's text.
export const selectionToolbarCustomActionSampleDataSchema = z.object({
  selection: z.string().max(MAX_CUSTOM_ACTION_SAMPLE_TEXT_LENGTH),
  targetCode: storedLanguageTagSchema,
  values: z.record(z.string(), z.string().max(MAX_CUSTOM_ACTION_SAMPLE_TEXT_LENGTH)),
})

export const selectionToolbarCustomActionNotebaseMappingSchema = z.object({
  id: z.string().nonempty(),
  localFieldId: z.string().nonempty(),
  notebaseColumnId: z.string().nonempty(),
  notebaseColumnNameSnapshot: z.string().trim().min(1),
})

export const selectionToolbarCustomActionNotebaseAccountSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  email: z.string().trim().min(1),
  image: z.string().trim().min(1).nullable().optional(),
})

export const selectionToolbarCustomActionNotebaseConnectionSchema = z.object({
  notebaseId: z.string().nonempty(),
  notebaseNameSnapshot: z.string().trim().min(1),
  connectedAccount: selectionToolbarCustomActionNotebaseAccountSchema,
  mappings: z.array(selectionToolbarCustomActionNotebaseMappingSchema),
  // Output fields the reader chose not to save. A field neither mapped nor
  // listed here is undecided, and every save reminds the reader about it.
  skippedFieldIds: z.array(z.string().nonempty()).optional(),
})

// Where an action's result can be saved besides the Notebase, on every
// action, built-in or not (src/types/config/connected-apps.ts).
const actionSaveDestinationShape = {
  // Where the save button saves. Left out: the Notebase. A destination the
  // action cannot use (not connected, or turned off for it) also reads as the
  // Notebase where it is used.
  saveDestination: saveDestinationSchema.optional(),
  anki: actionAnkiSettingsSchema.optional(),
  maimemo: actionMaimemoSettingsSchema.optional(),
}

export const selectionToolbarBuiltInActionStateSchema = z.object({
  enabled: z.boolean(),
  providerId: storedProviderIdSchema,
  notebaseConnection: selectionToolbarCustomActionNotebaseConnectionSchema.optional(),
  ...actionSaveDestinationShape,
  // Missing means the action's default key (BUILT_IN_ACTION_DEFAULT_SHORTCUTS);
  // empty means the user cleared it.
  shortcut: shortcutSchema.optional(),
})

export const selectionToolbarBuiltInActionsSchema = z.object({
  dictionary: selectionToolbarBuiltInActionStateSchema,
  // `.default()` is load-bearing: a config stored before v104 parses in UI
  // contexts that load ahead of the background migration, instead of needing
  // a repair (`parseConfig`), which would put in DEFAULT_CONFIG's state. Such
  // a config predates model choice, so it fills in the model the migrations
  // move the old tiers to (LEGACY_BUILT_IN_AI_PROVIDER_ID), not the one new
  // installs start on.
  sentenceAnalysis: selectionToolbarBuiltInActionStateSchema.default(() => ({
    enabled: true,
    providerId: LEGACY_BUILT_IN_AI_PROVIDER_ID,
  })),
  // For the same reason, for a config stored before v168. Off, as the action
  // is until the reader turns it on.
  sentenceAnalysisWords: selectionToolbarBuiltInActionStateSchema.default(() => ({
    enabled: false,
    providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
  })),
  // For the same reason as above. Off: a config stored before v105 has not
  // been through v106 either, which turns it on and unpins it, so it must not
  // land on the toolbar in the meantime.
  improveWriting: selectionToolbarBuiltInActionStateSchema.default(() => ({
    enabled: false,
    providerId: LEGACY_BUILT_IN_AI_PROVIDER_ID,
  })),
})

// An action as config stores it. Only its own shape is checked here. Whether
// its parts agree with each other is not (`getCustomActionConsistencyIssues`):
// an action that fails that check is kept with its data, and only it stops
// running. Nor is whether its provider exists: that is checked where it runs.
export const selectionToolbarCustomActionSchema = z.object({
  id: z.string().nonempty(),
  name: z.string().nonempty(),
  enabled: z.boolean().optional(),
  icon: z.string(),
  providerId: storedProviderIdSchema,
  systemPrompt: z.string(),
  prompt: z.string(),
  outputSchema: z.array(selectionToolbarCustomActionOutputFieldSchema).min(1),
  notebaseConnection: selectionToolbarCustomActionNotebaseConnectionSchema.optional(),
  ...actionSaveDestinationShape,
  // Runs the action on the selection. Missing or empty: no key. A custom
  // action starts with none, but for a copy Chat made of a built-in one, which
  // takes over its key; a built-in one reads its key from its state.
  shortcut: shortcutSchema.optional(),
  // HTML + Liquid template for the result. Optional, not defaulted, and never
  // syntax-checked here: a missing or blank layout renders the default field
  // list, and a template error must not fail the schema, where the repair
  // would take the layout out of the action (`parseConfig`).
  layout: z.string().max(MAX_CUSTOM_ACTION_LAYOUT_LENGTH).optional(),
  // The layout preview's sample, one value per output field. Every custom
  // action has one (v108 gave one to those from before); a built-in action
  // persists none, so its preview generates it. Bad sample data is dropped
  // rather than failing the action; the editor then generates a new one.
  sampleData: selectionToolbarCustomActionSampleDataSchema.optional().catch(undefined),
})

type CustomActionConsistencyInput = Pick<
  z.infer<typeof selectionToolbarCustomActionSchema>,
  "outputSchema" | "notebaseConnection"
>

export interface CustomActionConsistencyIssue {
  path: (string | number)[]
  message: string
}

/**
 * Whether an action's parts agree with each other: its output fields have
 * different names (the model answers by name), and its Notebase mappings each
 * point at one of its fields, once. An action that fails this cannot run, and
 * the options page marks it; the rest of the config is not affected.
 */
export function getCustomActionConsistencyIssues(
  action: CustomActionConsistencyInput,
): CustomActionConsistencyIssue[] {
  const issues: CustomActionConsistencyIssue[] = []
  const nameSet = new Set<string>()
  const outputFieldIds = new Set<string>()

  action.outputSchema.forEach((field, index) => {
    if (nameSet.has(field.name)) {
      issues.push({
        message: `Duplicate output schema name "${field.name}".`,
        path: ["outputSchema", index, "name"],
      })
      return
    }
    nameSet.add(field.name)
    outputFieldIds.add(field.id)
  })

  const connection = action.notebaseConnection
  if (!connection) {
    return issues
  }

  const mappingIdSet = new Set<string>()
  const localFieldIdSet = new Set<string>()
  const notebaseColumnIdSet = new Set<string>()

  connection.mappings.forEach((mapping, index) => {
    if (mappingIdSet.has(mapping.id)) {
      issues.push({
        message: `Duplicate notebase mapping id "${mapping.id}".`,
        path: ["notebaseConnection", "mappings", index, "id"],
      })
    }
    mappingIdSet.add(mapping.id)

    if (!outputFieldIds.has(mapping.localFieldId)) {
      issues.push({
        message: `Unknown output field id "${mapping.localFieldId}" in notebase mapping.`,
        path: ["notebaseConnection", "mappings", index, "localFieldId"],
      })
    }

    if (localFieldIdSet.has(mapping.localFieldId)) {
      issues.push({
        message: `Duplicate local field id "${mapping.localFieldId}" in notebase mappings.`,
        path: ["notebaseConnection", "mappings", index, "localFieldId"],
      })
    }
    localFieldIdSet.add(mapping.localFieldId)

    if (notebaseColumnIdSet.has(mapping.notebaseColumnId)) {
      issues.push({
        message: `Duplicate notebase column id "${mapping.notebaseColumnId}" in notebase mappings.`,
        path: ["notebaseConnection", "mappings", index, "notebaseColumnId"],
      })
    }
    notebaseColumnIdSet.add(mapping.notebaseColumnId)
  })

  return issues
}

export function isCustomActionConsistent(action: CustomActionConsistencyInput): boolean {
  return getCustomActionConsistencyIssues(action).length === 0
}

/**
 * The action editor's schema: the stored shape plus the consistency checks,
 * so the form says what is wrong before an action that cannot run is saved.
 */
export const selectionToolbarCustomActionEditorSchema =
  selectionToolbarCustomActionSchema.superRefine((action, ctx) => {
    for (const issue of getCustomActionConsistencyIssues(action)) {
      ctx.addIssue({ code: "custom", message: issue.message, path: issue.path })
    }
  })

// An action is known by its id: two actions may share a name (each device can
// add one of the same name, and settings sync keeps both). The options page
// still steers an action made by hand away from a taken name.
export const selectionToolbarCustomActionsSchema = z
  .array(selectionToolbarCustomActionSchema)
  .superRefine((actions, ctx) => {
    const idSet = new Set<string>()
    actions.forEach((action, index) => {
      if (isBuiltInActionId(action.id)) {
        ctx.addIssue({
          code: "custom",
          message: `Action id "${action.id}" is reserved for a built-in action.`,
          path: [index, "id"],
        })
      }

      if (idSet.has(action.id)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate action id "${action.id}"`,
          path: [index, "id"],
        })
      }
      idSet.add(action.id)
    })
  })

// TODO: make these vairbale shorter by deleteing SelectionToolbar or "selectionToolbar"
export type SelectionToolbarCustomActionOutputType = z.infer<
  typeof selectionToolbarCustomActionOutputTypeSchema
>
export type SelectionToolbarCustomActionOutputField = z.infer<
  typeof selectionToolbarCustomActionOutputFieldSchema
>
export type SelectionToolbarCustomActionSampleData = z.infer<
  typeof selectionToolbarCustomActionSampleDataSchema
>
export type SelectionToolbarCustomActionNotebaseMapping = z.infer<
  typeof selectionToolbarCustomActionNotebaseMappingSchema
>
export type SelectionToolbarCustomActionNotebaseAccount = z.infer<
  typeof selectionToolbarCustomActionNotebaseAccountSchema
>
export type SelectionToolbarCustomActionNotebaseConnection = z.infer<
  typeof selectionToolbarCustomActionNotebaseConnectionSchema
>
export type SelectionToolbarBuiltInActionState = z.infer<
  typeof selectionToolbarBuiltInActionStateSchema
>
export type SelectionToolbarBuiltInActions = z.infer<typeof selectionToolbarBuiltInActionsSchema>
export type SelectionToolbarCustomAction = z.infer<typeof selectionToolbarCustomActionSchema>
