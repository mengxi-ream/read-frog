// A reader whose files have hashes for names gets the order of a chapter's pages from its own server,
// as an answer with those names in it. Where a rule says which answer that is, it is read once more,
// from the browser's copy of it: the site is asked again only where there is none.

/** Where each name is in the site's answer. */
export type PageList = ReadonlyMap<string, number>

/** The names in the answer that the site got from `address`. Null where none can be had. */
export async function readPageList(address: string, signal: AbortSignal): Promise<PageList | null> {
  // Safari keeps no answer that doesn't say how long it is good for, and would ask the site again.
  if (import.meta.env.BROWSER === "safari") return null
  try {
    // With cookies, as the site asked for it: Firefox looks for what came without them elsewhere.
    const answer = await fetch(address, { cache: "force-cache", credentials: "include", signal })
    const names = (await answer.text()).match(/[^\s"/\\]+/g) ?? []
    return new Map(names.map((name, place) => [name, place]))
  } catch {
    return null
  }
}
