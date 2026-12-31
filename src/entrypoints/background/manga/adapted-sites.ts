import { storage } from "#imports"
import { ADAPTED_SITES_KEY, areOfOneSite, readAdaptedSites } from "@/utils/manga/adapted-sites"

const MAX_ADAPTED_SITES = 100

let change: Promise<unknown> = Promise.resolve()

/** Keeps the addresses of a shape as a manga site's chapters, or forgets all of that site. */
export function keepAdaptedSite(shape: string, adapted: boolean): Promise<void> {
  // One after the other: two tabs may each have a site to keep.
  const run = change.then(async () => {
    const kept = await readAdaptedSites()
    const next = adapted
      ? [...kept.filter((other) => other !== shape), shape].slice(-MAX_ADAPTED_SITES)
      : kept.filter((other) => !areOfOneSite(other, shape))
    await storage.setItem(ADAPTED_SITES_KEY, next)
  })
  change = run.catch(() => undefined)
  return run
}
