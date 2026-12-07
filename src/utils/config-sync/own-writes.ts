import { dequal } from "dequal"

// Writes of the config that are not a change the user made: a migration, the
// sync's own landing, the recovery reset, what Google Drive sync brought. The
// change tracker sees each as a storage change like any other, so whoever
// writes one announces the value first, and the tracker notes nothing of that
// value, once. Beta turned on or off by one is still handled as Beta's.

/**
 * Who wrote a config that is not a change the user made: this extension (a
 * migration, the sync's own landing, the recovery reset), or Google Drive
 * sync, which brings what was changed in another browser.
 */
export type OwnWriteSource = "extension" | "drive"

const MAX_EXPECTED = 8

const expected: Array<{ value: unknown; source: OwnWriteSource }> = []

/** Storage keeps a value as JSON: a field set to `undefined` is not kept. */
function asStored(value: unknown): unknown {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

/** The config about to be written, exactly as written: the change tracker notes nothing of it, once. */
export function expectConfigWrite(config: unknown, source: OwnWriteSource = "extension"): void {
  expected.push({ value: asStored(config), source })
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

/**
 * Who wrote `value`, when it is a write announced by `expectConfigWrite`,
 * which it then forgets; null for a write nobody announced, the user's.
 */
export function takeExpectedConfigWrite(value: unknown): OwnWriteSource | null {
  const stored = asStored(value)
  const index = expected.findIndex((candidate) => dequal(candidate.value, stored))
  if (index === -1) return null
  const [taken] = expected.splice(index, 1)
  return taken!.source
}

/** Tests only. */
export function clearExpectedConfigWrites(): void {
  expected.length = 0
}
