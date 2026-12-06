import { dequal } from "dequal"

// Writes of the config that are not a change the user made: a migration, the
// sync's own landing, the recovery reset. The change tracker sees each as a
// storage change like any other, so whoever writes one announces the value
// first, and the tracker skips that value once.

const MAX_EXPECTED = 8

const expected: unknown[] = []

/** Storage keeps a value as JSON: a field set to `undefined` is not kept. */
function asStored(value: unknown): unknown {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

/** The config about to be written, exactly as written: the change tracker skips it once. */
export function expectConfigWrite(config: unknown): void {
  expected.push(asStored(config))
  if (expected.length > MAX_EXPECTED) expected.shift()
}

/**
 * Whether writing `value` over `stored` leaves the stored value as it is. Such
 * a write fires no change: announced, it would stay expected, and the tracker
 * would skip the user's next write of that value.
 */
export function writeChangesNothing(value: unknown, stored: unknown): boolean {
  return dequal(asStored(value), asStored(stored))
}

/** Whether `value` is a write announced by `expectConfigWrite`, which it then forgets. */
export function takeExpectedConfigWrite(value: unknown): boolean {
  const stored = asStored(value)
  const index = expected.findIndex((candidate) => dequal(candidate, stored))
  if (index === -1) return false
  expected.splice(index, 1)
  return true
}

/** Tests only. */
export function clearExpectedConfigWrites(): void {
  expected.length = 0
}
