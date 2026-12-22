import { MANGA_FETCH_TIMEOUT_MS } from "./protocol"

/**
 * The file `ask` requests, for as long as it keeps coming: a slow line may take minutes over
 * it. It is given up once its server sent nothing for `MANGA_FETCH_TIMEOUT_MS`.
 */
export async function readPictureFile(
  ask: (signal: AbortSignal) => Promise<Response>,
  signal?: AbortSignal,
): Promise<Blob> {
  const silence = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const listen = () => {
    clearTimeout(timer)
    timer = setTimeout(() => silence.abort(), MANGA_FETCH_TIMEOUT_MS)
  }
  listen()
  try {
    const response = await ask(signal ? AbortSignal.any([signal, silence.signal]) : silence.signal)
    // Only to hear that more of the file came. The bytes themselves are left alone: in Firefox
    // those a content script reads this way belong to the page, and can't be looked at.
    const copy = response.clone().body?.getReader()
    let ended = copy === undefined
    while (!ended) {
      listen()
      ended = (await copy!.read()).done
    }
    return await response.blob()
  } finally {
    clearTimeout(timer)
  }
}
