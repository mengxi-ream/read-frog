import type { MangaCanvasRecipe, MangaCanvasReply, MangaCanvasSourceFile } from "./canvas-protocol"
import type { MangaCanvasDraw } from "./contract"
import {
  MANGA_CANVAS_DRAWN_EVENT,
  MANGA_CANVAS_REPLY_EVENT,
  MANGA_CANVAS_REQUEST_EVENT,
} from "./canvas-protocol"
import { MANGA_MAX_CANVAS_DRAWS, MANGA_MAX_CANVAS_SOURCES } from "./contract"

// Runs in the page's own world, on the sites whose reader draws manga on a canvas
// (entrypoints/manga-canvas.content.ts). Such a canvas can't be read back: the reader draws
// pictures from other origins on it. So this notes what a reader draws, from which files, and
// hands that to the content script, which sends the files as the site served them and the
// draws to the server to put the page together again.

/** A file pictures are drawn from: one per address, or per Blob made into a bitmap. */
interface Source {
  url: string | null
  blob: Blob | null
}

/** A picture as `drawImage` gets it: its file, and where in the file it starts. */
interface Drawable {
  source: Source
  offsetX: number
  offsetY: number
  width: number
  height: number
}

interface Draw extends Omit<MangaCanvasDraw, "source"> {
  source: Source
}

interface Recording {
  width: number
  height: number
  version: number
  draws: Draw[]
  /** Something was drawn that can't be told again: a video frame, a turned picture. */
  broken: boolean
  timer: ReturnType<typeof setTimeout> | undefined
}

/** Drawing settles when a canvas gets nothing new for this long. */
const SETTLE_MS = 300
/** Pictures drawn from `blob:` addresses that a reader revoked, kept a while to be read. */
const KEPT_REVOKED_URLS = 16
/** The files behind the page's last `blob:` addresses, until a draw holds them. */
const KEPT_BLOBS = 16

const INSTALLED = Symbol.for("read-frog.manga-canvas-recorder")

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}

export function installMangaCanvasRecorder(): void {
  const page = window as unknown as Record<symbol, boolean>
  if (page[INSTALLED]) return
  page[INSTALLED] = true

  const recordings = new WeakMap<HTMLCanvasElement, Recording>()
  const sourcesByUrl = new Map<string, Source>()
  const sourcesByBlob = new WeakMap<Blob, Source>()
  const bitmaps = new WeakMap<ImageBitmap, Drawable>()
  const drawnBlobUrls = new Set<string>()
  const keptRevokedUrls: string[] = []
  // A reader may revoke a picture's address as soon as the picture loaded, before it draws it:
  // the file is kept from when the address is made, and a draw from the address holds it.
  const blobsByUrl = new Map<string, Blob>()

  const originalCreate = URL.createObjectURL.bind(URL)
  const originalRevoke = URL.revokeObjectURL.bind(URL)
  const originalFetch = window.fetch.bind(window)

  URL.createObjectURL = function (object: Blob | MediaSource) {
    const url = originalCreate(object)
    try {
      if (object instanceof Blob) {
        blobsByUrl.set(url, object)
        if (blobsByUrl.size > KEPT_BLOBS) blobsByUrl.delete(blobsByUrl.keys().next().value!)
      }
    } catch {}
    return url
  }

  function sourceForUrl(url: string): Source {
    let source = sourcesByUrl.get(url)
    if (!source) {
      source = { url, blob: null }
      sourcesByUrl.set(url, source)
      // Bounded: a long session on a reader passes through thousands of addresses.
      if (sourcesByUrl.size > 512) sourcesByUrl.delete(sourcesByUrl.keys().next().value!)
    }
    return source
  }

  function sourceForBlob(blob: Blob): Source {
    let source = sourcesByBlob.get(blob)
    if (!source) {
      source = { url: null, blob }
      sourcesByBlob.set(blob, source)
    }
    return source
  }

  /** What `image` is drawn from, or null for what can't be read again (a video, a canvas). */
  function drawableOf(image: unknown): Drawable | null {
    if (image instanceof HTMLImageElement) {
      const url = image.currentSrc || image.src
      if (!url || !image.naturalWidth) return null
      const blob = url.startsWith("blob:") ? blobsByUrl.get(url) : undefined
      if (url.startsWith("blob:") && !blob) {
        drawnBlobUrls.add(url)
        if (drawnBlobUrls.size > 512) drawnBlobUrls.delete(drawnBlobUrls.values().next().value!)
      }
      return {
        source: blob ? sourceForBlob(blob) : sourceForUrl(url),
        offsetX: 0,
        offsetY: 0,
        width: image.naturalWidth,
        height: image.naturalHeight,
      }
    }
    if (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap) {
      return bitmaps.get(image) ?? null
    }
    return null
  }

  function reset(recording: Recording, canvas: HTMLCanvasElement) {
    recording.width = canvas.width
    recording.height = canvas.height
    recording.draws = []
    recording.broken = false
    recording.version++
  }

  function recordingOf(canvas: HTMLCanvasElement): Recording {
    let recording = recordings.get(canvas)
    if (!recording) {
      recording = {
        width: canvas.width,
        height: canvas.height,
        version: 1,
        draws: [],
        broken: false,
        timer: undefined,
      }
      recordings.set(canvas, recording)
    } else if (recording.width !== canvas.width || recording.height !== canvas.height) {
      reset(recording, canvas)
    }
    return recording
  }

  function settleLater(canvas: HTMLCanvasElement, recording: Recording) {
    clearTimeout(recording.timer)
    recording.timer = setTimeout(() => {
      canvas.dispatchEvent(
        new CustomEvent(MANGA_CANVAS_DRAWN_EVENT, {
          detail: String(recording.version),
          bubbles: true,
          composed: true,
        }),
      )
    }, SETTLE_MS)
  }

  function record(context: CanvasRenderingContext2D, image: unknown, args: number[]) {
    const canvas = context.canvas
    if (!(canvas instanceof HTMLCanvasElement)) return
    const recording = recordingOf(canvas)
    const drawable = drawableOf(image)
    const width = drawable?.width ?? 0
    const height = drawable?.height ?? 0
    let [sx, sy, sw, sh, dx, dy, dw, dh] =
      args.length >= 8
        ? args
        : args.length >= 4
          ? [0, 0, width, height, args[0]!, args[1]!, args[2]!, args[3]!]
          : [0, 0, width, height, args[0]!, args[1]!, width, height]
    const transform = context.getTransform()
    if (transform.b !== 0 || transform.c !== 0 || transform.a <= 0 || transform.d <= 0) {
      recording.broken = true
      settleLater(canvas, recording)
      return
    }
    dx = transform.a * dx! + transform.e
    dy = transform.d * dy! + transform.f
    dw = transform.a * dw!
    dh = transform.d * dh!
    // A draw that leaves nothing on the canvas, such as the 1×1 picture some readers draw at
    // (-1, -1) to mark it, doesn't belong to the page.
    if (dw <= 0 || dh <= 0 || dx + dw <= 0 || dy + dh <= 0) return
    if (dx >= canvas.width || dy >= canvas.height) return
    if (!drawable) {
      recording.broken = true
      settleLater(canvas, recording)
      return
    }
    if (dx <= 0 && dy <= 0 && dx + dw >= canvas.width && dy + dh >= canvas.height) {
      reset(recording, canvas)
    }
    const draw: Draw = {
      source: drawable.source,
      sx: Math.round(sx! + drawable.offsetX),
      sy: Math.round(sy! + drawable.offsetY),
      sw: Math.round(sw!),
      sh: Math.round(sh!),
      dx: Math.round(dx),
      dy: Math.round(dy),
      dw: Math.round(dw),
      dh: Math.round(dh),
    }
    // A reader that fades a page in draws it again and again in one place.
    const last = recording.draws.at(-1)
    if (
      last &&
      last.source === draw.source &&
      (["sx", "sy", "sw", "sh", "dx", "dy", "dw", "dh"] as const).every(
        (key) => last[key] === draw[key],
      )
    ) {
      settleLater(canvas, recording)
      return
    }
    recording.draws.push(draw)
    if (recording.draws.length > MANGA_MAX_CANVAS_DRAWS) recording.broken = true
    settleLater(canvas, recording)
  }

  // Reflect.get/apply behave like `.drawImage` and `.call`; they only satisfy unbound-method.
  const drawImage = Reflect.get(CanvasRenderingContext2D.prototype, "drawImage") as Function
  CanvasRenderingContext2D.prototype.drawImage = function (
    this: CanvasRenderingContext2D,
    image: CanvasImageSource,
    ...args: number[]
  ) {
    try {
      record(this, image, args)
    } catch {
      // Recording never gets in the reader's way.
    }
    return Reflect.apply(drawImage, this, [image, ...args])
  } as typeof CanvasRenderingContext2D.prototype.drawImage

  const clearRect = Reflect.get(CanvasRenderingContext2D.prototype, "clearRect") as Function
  CanvasRenderingContext2D.prototype.clearRect = function (
    this: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
  ) {
    try {
      const canvas = this.canvas
      const transform = this.getTransform()
      if (
        canvas instanceof HTMLCanvasElement &&
        transform.b === 0 &&
        transform.c === 0 &&
        transform.a * x + transform.e <= 0 &&
        transform.d * y + transform.f <= 0 &&
        transform.a * (x + w) + transform.e >= canvas.width &&
        transform.d * (y + h) + transform.f >= canvas.height
      ) {
        const recording = recordings.get(canvas)
        if (recording) reset(recording, canvas)
      }
    } catch {}
    Reflect.apply(clearRect, this, [x, y, w, h])
  }

  // Setting a canvas's size, even to the size it has, clears it.
  for (const key of ["width", "height"] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, key)
    const get: unknown = Reflect.get(descriptor ?? {}, "get")
    const set: unknown = Reflect.get(descriptor ?? {}, "set")
    if (!descriptor || typeof get !== "function" || typeof set !== "function") continue
    Object.defineProperty(HTMLCanvasElement.prototype, key, {
      ...descriptor,
      set(this: HTMLCanvasElement, value: number) {
        Reflect.apply(set, this, [value])
        try {
          const recording = recordings.get(this)
          if (recording) reset(recording, this)
        } catch {}
      },
      get(this: HTMLCanvasElement): number {
        return Reflect.apply(get, this, []) as number
      },
    })
  }

  if (typeof window.createImageBitmap === "function") {
    const createImageBitmap = Reflect.get(window, "createImageBitmap") as Function
    window.createImageBitmap = function (
      this: unknown,
      image: ImageBitmapSource,
      ...rest: unknown[]
    ) {
      const promise: Promise<ImageBitmap> = Reflect.apply(createImageBitmap, this, [image, ...rest])
      try {
        const options: ImageBitmapOptions | undefined = rest.find(
          (value): value is ImageBitmapOptions => typeof value === "object" && value !== null,
        )
        // Resized or flipped bitmaps aren't the file any more.
        const plain =
          !options ||
          (options.resizeWidth === undefined &&
            options.resizeHeight === undefined &&
            (options.imageOrientation === undefined ||
              options.imageOrientation === "from-image" ||
              (options.imageOrientation as string) === "none"))
        const crop = rest.length >= 4 ? (rest.slice(0, 4) as number[]) : null
        const base: Drawable | null =
          image instanceof Blob
            ? { source: sourceForBlob(image), offsetX: 0, offsetY: 0, width: 0, height: 0 }
            : drawableOf(image)
        if (plain && base && (!crop || crop.every((value) => typeof value === "number"))) {
          void promise.then(
            (bitmap) => {
              bitmaps.set(bitmap, {
                source: base.source,
                offsetX: base.offsetX + (crop ? crop[0]! : 0),
                offsetY: base.offsetY + (crop ? crop[1]! : 0),
                width: bitmap.width,
                height: bitmap.height,
              })
            },
            () => {},
          )
        }
      } catch {}
      return promise
    }
  }

  // An address made where this can't see (a worker) and drawn: when the reader revokes it, the
  // page still needs the file, so the last few of those are revoked later.
  URL.revokeObjectURL = function (url: string) {
    if (drawnBlobUrls.has(url)) {
      drawnBlobUrls.delete(url)
      keptRevokedUrls.push(url)
      while (keptRevokedUrls.length > KEPT_REVOKED_URLS) originalRevoke(keptRevokedUrls.shift()!)
      return
    }
    originalRevoke(url)
  }

  async function readSource(source: Source): Promise<MangaCanvasSourceFile> {
    try {
      let blob = source.blob
      if (!blob) {
        const response = await originalFetch(source.url!, { credentials: "include" })
        if (!response.ok) throw new Error(String(response.status))
        blob = await response.blob()
      }
      return { base64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())), url: null }
    } catch {
      // Another origin's file without CORS: the extension may fetch it itself.
      return { base64: null, url: source.url?.startsWith("http") ? source.url : null }
    }
  }

  async function recipeOf(canvas: HTMLCanvasElement): Promise<MangaCanvasRecipe | null> {
    const recording = recordings.get(canvas)
    if (!recording || recording.broken || recording.draws.length === 0) return null
    if (recording.width !== canvas.width || recording.height !== canvas.height) return null
    const sources: Source[] = []
    const draws: MangaCanvasDraw[] = recording.draws.map(({ source, ...draw }) => {
      let index = sources.indexOf(source)
      if (index === -1) index = sources.push(source) - 1
      return { source: index, ...draw }
    })
    if (sources.length > MANGA_MAX_CANVAS_SOURCES) return null
    const version = recording.version
    const files = await Promise.all(sources.map(readSource))
    return { width: recording.width, height: recording.height, version, sources: files, draws }
  }

  document.addEventListener(
    MANGA_CANVAS_REQUEST_EVENT,
    (event) => {
      const canvas = event.composedPath()[0]
      const id = (event as CustomEvent<unknown>).detail
      if (!(canvas instanceof HTMLCanvasElement) || typeof id !== "string") return
      void recipeOf(canvas)
        .catch(() => null)
        .then((recipe) => {
          const reply: MangaCanvasReply = { id, recipe }
          document.dispatchEvent(
            new CustomEvent(MANGA_CANVAS_REPLY_EVENT, { detail: JSON.stringify(reply) }),
          )
        })
    },
    true,
  )
}
