import { storage } from "#imports"
import { ADAPTED_SITES_KEY, areOfOneSite, readAdaptedSites } from "@/utils/manga/adapted-sites"

const MAX_ADAPTED_SITES = 100

let change: Promise<unknown> = Promise.resolve()

/** One after the other: two tabs may each have a site to keep. */
function changeKept(next: (kept: string[]) => string[]): Promise<void> {
  const run = change.then(async () => {
    await storage.setItem(ADAPTED_SITES_KEY, next(await readAdaptedSites()))
  })
  change = run.catch(() => undefined)
  return run
}

/** Keeps the addresses of these shapes as a manga site's chapters. */
export function keepAdaptedSite(shapes: readonly string[]): Promise<void> {
  return changeKept((kept) =>
    [...kept.filter((other) => !shapes.includes(other)), ...shapes].slice(-MAX_ADAPTED_SITES),
  )
}

/** Forgets all that is kept of the site that `shape` is of. */
export function forgetAdaptedSite(shape: string): Promise<void> {
  return changeKept((kept) => kept.filter((other) => !areOfOneSite(other, shape)))
}
