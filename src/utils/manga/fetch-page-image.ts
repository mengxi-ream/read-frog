import { MANGA_IMAGE_ACCEPT } from "./protocol"
import { readPictureFile } from "./read-picture-file"

/**
 * Runs a request whose answer the browser kept from the page once more, with the page let read it;
 * null where it can't be let.
 */
export type WhileLetRead = (
  url: string,
  ask: () => Promise<Response>,
  signal: AbortSignal,
) => Promise<Response | null>

/**
 * A picture's file, asked for from the page itself. A server that lets every origin read its
 * pictures (`Access-Control-Allow-Origin: *`) can only be asked without cookies: with them, the
 * browser keeps its answer from the page, unless `whileLetRead` has it do otherwise.
 */
export async function fetchPageImage(
  url: string,
  request: typeof fetch = fetch,
  whileLetRead?: WhileLetRead,
): Promise<Blob> {
  return await readPictureFile(async (signal) => {
    const response = await ask(url, request, signal, whileLetRead)
    if (!response.ok) throw new Error(`The picture answered ${response.status}`)
    return response
  })
}

async function ask(
  url: string,
  request: typeof fetch,
  signal: AbortSignal,
  whileLetRead?: WhileLetRead,
): Promise<Response> {
  if (!url.startsWith("http")) return await request(url, { signal })
  const headers = { Accept: MANGA_IMAGE_ACCEPT }
  const withCookies = () => request(url, { credentials: "include", headers, signal })
  try {
    return await withCookies()
  } catch {
    signal.throwIfAborted()
  }
  try {
    const response = await whileLetRead?.(url, withCookies, signal)
    if (response) return response
  } catch {
    // The leave is for this one address: it does nothing for one that redirects.
    signal.throwIfAborted()
  }
  return await request(url, { credentials: "omit", headers, signal })
}
