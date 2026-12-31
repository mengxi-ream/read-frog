import { storage } from "#imports"
import { ADAPTED_SITES_KEY, readAdaptedSites } from "@/utils/manga/adapted-sites"

const MAX_ADAPTED_SITES = 100

let change: Promise<unknown> = Promise.resolve()

/** Keeps the addresses of a shape as a manga site's chapters, or forgets them. */
export function keepAdaptedSite(shape: string, adapted: boolean): Promise<void> {
  // One after the other: two tabs may each have a site to keep.
  const run = change.then(async () => {
    const others = (await readAdaptedSites()).filter((kept) => kept !== shape)
    const next = adapted ? [...others, shape].slice(-MAX_ADAPTED_SITES) : others
    await storage.setItem(ADAPTED_SITES_KEY, next)
  })
  change = run.catch(() => undefined)
  return run
}
