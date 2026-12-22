import { MANGA_FETCH_TIMEOUT_MS, MANGA_IMAGE_ACCEPT } from "./protocol"

/**
 * A picture asked for from the page itself. A server that lets every origin read its pictures
 * (`Access-Control-Allow-Origin: *`) can only be asked without cookies: with them, the browser
 * keeps its answer from the page.
 */
export async function fetchPageImage(
  url: string,
  request: typeof fetch = fetch,
): Promise<Response> {
  if (!url.startsWith("http")) return await request(url)
  const headers = { Accept: MANGA_IMAGE_ACCEPT }
  // For both: a server that kept the first one waiting would keep the second.
  const signal = AbortSignal.timeout(MANGA_FETCH_TIMEOUT_MS)
  try {
    return await request(url, { credentials: "include", headers, signal })
  } catch {
    return await request(url, { credentials: "omit", headers, signal })
  }
}
