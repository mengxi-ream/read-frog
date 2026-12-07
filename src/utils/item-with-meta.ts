import { storage } from "#imports"

type LocalItemKey = `local:${string}`

/** WXT keeps an item's meta under the item's key followed by "$". */
function metaKeyOf(key: LocalItemKey): LocalItemKey {
  return `${key}$`
}

function asMeta(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/**
 * Writes an item and its meta in one storage write, the meta merged into the
 * stored one as `storage.setMeta` merges it (a field given as null or
 * undefined goes). A reader of both (`getItemWithMeta`) never gets one without
 * the other: cloud sync, given the config with the meta from before it, would
 * date the user's change to before it was made.
 */
export async function setItemWithMeta(
  key: LocalItemKey,
  value: unknown,
  meta: Record<string, unknown>,
): Promise<void> {
  const merged = { ...asMeta(await storage.getItem<unknown>(metaKeyOf(key))) }
  for (const [field, fieldValue] of Object.entries(meta)) {
    if (fieldValue === null || fieldValue === undefined) delete merged[field]
    else merged[field] = fieldValue
  }
  await storage.setItems([
    { key, value },
    { key: metaKeyOf(key), value: merged },
  ])
}

/** An item and its meta, read in one storage read (see `setItemWithMeta`). */
export async function getItemWithMeta(
  key: LocalItemKey,
): Promise<{ value: unknown; meta: Record<string, unknown> }> {
  const [item, meta] = await storage.getItems([key, metaKeyOf(key)])
  return { value: item?.value ?? null, meta: asMeta(meta?.value) }
}
