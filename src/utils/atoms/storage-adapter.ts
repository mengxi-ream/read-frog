import type { ZodSchema } from "zod"
import { storage } from "#imports"
import { setItemWithMeta } from "@/utils/item-with-meta"
import { isNonNullish } from "@/utils/utils"

export const storageAdapter = {
  async get<T>(key: string, fallback: T, schema: ZodSchema<T>): Promise<T> {
    const value = await storage.getItem<T>(`local:${key}`)
    if (isNonNullish(value)) {
      const parsedValue = schema.safeParse(value)
      if (parsedValue.success) {
        return parsedValue.data
      }
    }
    return fallback
  },
  /** Writes `value`, and with `meta` its meta too, in the same storage write (`setItemWithMeta`). */
  async set<T>(key: string, value: T, schema: ZodSchema<T>, meta?: Record<string, unknown>) {
    const parsedValue = schema.safeParse(value)
    if (!parsedValue.success) {
      throw new Error(parsedValue.error.message)
    }
    if (meta) {
      await setItemWithMeta(`local:${key}`, parsedValue.data, meta)
    } else {
      await storage.setItem(`local:${key}`, parsedValue.data)
    }
  },
  // oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- T preserves caller callback typing for typed storage values.
  watch<T>(key: string, callback: (newValue: T) => void) {
    const unwatch = storage.watch<T>(`local:${key}`, (newValue) => {
      if (isNonNullish(newValue)) callback(newValue)
    })
    return unwatch
  },
}
