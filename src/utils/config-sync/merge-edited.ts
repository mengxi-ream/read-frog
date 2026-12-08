import { dequal } from "dequal"

/**
 * What a save of an editor writes for an item sync keeps in step: `edited`,
 * each key the user left as `before` has it taking what the item has `now`.
 * An editor holds a copy of the item while it is open, and a change from
 * another device may land meanwhile. Written whole, the copy would take that
 * change back, and cloud sync would send that to every device as a change
 * made now. An item the user added has no key before.
 */
export function mergeEdited<T extends object>(before: Partial<T>, edited: T, now: T): T {
  const merged: Record<string, unknown> = {}
  const keys = new Set([...Object.keys(edited), ...Object.keys(now)]) as Set<keyof T & string>
  for (const key of keys) {
    const value = dequal(edited[key], before[key]) ? now[key] : edited[key]
    if (value !== undefined) merged[key] = value
  }
  return merged as T
}
