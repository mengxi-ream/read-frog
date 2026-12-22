import { MANGA_IMAGE_ACCEPT } from "./protocol"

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
  try {
    return await request(url, { credentials: "include", headers })
  } catch {
    return await request(url, { credentials: "omit", headers })
  }
}
