import { z } from "zod"

// Apps outside Read Frog an AI action's result can be saved to, in place of
// the Notebase: one destination per save. Every call to them is made by the
// background (src/entrypoints/background/connected-apps.ts).

export const CONNECTED_APP_IDS = ["anki", "maimemo"] as const
export type ConnectedAppId = (typeof CONNECTED_APP_IDS)[number]

export const SAVE_DESTINATIONS = ["notebase", ...CONNECTED_APP_IDS] as const
export type SaveDestination = (typeof SAVE_DESTINATIONS)[number]
export const saveDestinationSchema = z.enum(SAVE_DESTINATIONS)

export const DEFAULT_ANKI_CONNECT_URL = "http://127.0.0.1:8765"

/** An address AnkiConnect can be called at: http or https, with a host. */
export function isAnkiConnectUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== ""
  } catch {
    return false
  }
}

/**
 * The address a reader typed, as one to call: AnkiConnect's default when
 * empty, with `http://` in front when it has no scheme. Typed without one,
 * `127.0.0.1:8765` would be read as a path in the extension, and
 * `localhost:8765` as a scheme of its own. Null when it is still not an
 * http(s) address.
 */
export function normalizeAnkiConnectUrl(input: string): string | null {
  const trimmed = input.trim()
  if (trimmed === "") return DEFAULT_ANKI_CONNECT_URL
  const url = /^[a-z][\d+.a-z-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
  return isAnkiConnectUrl(url) ? url : null
}

/**
 * The value an Anki mapping takes from where the note came from (来源) rather
 * than from an output field. Output field ids are UUIDs or preset ids, never
 * this.
 */
export const ANKI_ORIGIN_FIELD_ID = "@origin"

export const ankiFieldMappingSchema = z.object({
  /** An output field's id, or `ANKI_ORIGIN_FIELD_ID`. */
  fieldId: z.string().nonempty(),
  ankiField: z.string().trim().min(1),
})

// Several output fields may go into one Anki field: their values are joined
// with line breaks, in the action's field order.
export const actionAnkiSettingsSchema = z.object({
  enabled: z.boolean(),
  deckName: z.string().trim().min(1),
  modelName: z.string().trim().min(1),
  // Present when Read Frog makes this note type, with these fields in this
  // order, on the first save that finds Anki without it. Left out when the
  // reader picked a note type of their own. Read Frog never changes a note
  // type that exists: in Anki, changing its fields forces a full one-way sync.
  createdModelFields: z.array(z.string().trim().min(1)).min(1).optional(),
  mappings: z.array(ankiFieldMappingSchema),
  // Fields the reader chose not to save. A field neither mapped nor listed
  // here is undecided.
  skippedFieldIds: z.array(z.string().nonempty()).optional(),
})

export const actionMaimemoSettingsSchema = z.object({
  enabled: z.boolean(),
  // Maimemo's id for the notepad the words go to: a save finds it by this
  // alone, so a rename in Maimemo changes nothing. Only the options page sets
  // it: when the reader turns Maimemo on, picks or makes a notepad, or
  // connects Maimemo (each action with Maimemo on whose notepad that account
  // lacks then gets one). Left out: none picked yet, and the action can't
  // save to Maimemo.
  notepadId: z.string().nonempty().optional(),
  // The notepad's title when last seen, for showing it.
  notepadTitle: z.string().trim().min(1),
  // The output field that holds the word. Left out: the field whose id ends
  // in `dictionary-term`.
  wordFieldId: z.string().nonempty().optional(),
})

// Maimemo has nothing here: its connection is kept with the reader's Read Frog
// account, on the server (utils/connected-apps/maimemo/connection.ts).
// `.default()` lets a config stored before v159 parse in UI contexts that load
// ahead of the background migration.
export const connectedAppsSchema = z
  .object({
    anki: z.object({
      // Whether the reader connected Anki. Whether it is running is checked on
      // each computer, by the settings card (use-anki-status.ts) and by each
      // save, and never written here.
      connected: z.boolean(),
      url: z.string().trim().refine(isAnkiConnectUrl),
      // AnkiConnect's optional API key. Not called `apiKey`, which a config
      // export without API keys leaves out: this one stays in it.
      secretKey: z.string().optional(),
    }),
  })
  .default(() => ({
    anki: { connected: false, url: DEFAULT_ANKI_CONNECT_URL },
  }))

export type AnkiFieldMapping = z.infer<typeof ankiFieldMappingSchema>
export type ActionAnkiSettings = z.infer<typeof actionAnkiSettingsSchema>
export type ActionMaimemoSettings = z.infer<typeof actionMaimemoSettingsSchema>
export type ConnectedAppsConfig = z.infer<typeof connectedAppsSchema>
