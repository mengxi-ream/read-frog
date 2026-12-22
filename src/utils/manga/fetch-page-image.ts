import { MANGA_IMAGE_ACCEPT } from "./protocol"
import { readPictureFile } from "./read-picture-file"

/**
 * A picture's file, asked for from the page itself. A server that lets every origin read its
 * pictures (`Access-Control-Allow-Origin: *`) can only be asked without cookies: with them, the
 * browser keeps its answer from the page.
 */
export async function fetchPageImage(url: string, request: typeof fetch = fetch): Promise<Blob> {
  return await readPictureFile(async (signal) => {
    const response = await ask(url, request, signal)
    if (!response.ok) throw new Error(`The picture answered ${response.status}`)
    return response
  })
}

async function ask(url: string, request: typeof fetch, signal: AbortSignal): Promise<Response> {
  if (!url.startsWith("http")) return await request(url, { signal })
  const headers = { Accept: MANGA_IMAGE_ACCEPT }
  try {
    return await request(url, { credentials: "include", headers, signal })
  } catch {
    return await request(url, { credentials: "omit", headers, signal })
  }
}
