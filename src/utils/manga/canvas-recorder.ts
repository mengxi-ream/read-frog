import type { MangaCanvasDraw } from "@read-frog/api-contract"
import type {
  MangaCanvasRecipe,
  MangaCanvasReply,
  MangaCanvasSourceFile,
  MangaCanvasState,
} from "./canvas-protocol"
import { Sha256Hex } from "@/utils/hash"
import {
  MANGA_CANVAS_DRAWN_EVENT,
  MANGA_CANVAS_HURRY_EVENT,
  MANGA_CANVAS_LOOK_EVENT,
  MANGA_CANVAS_MAX_PIXELS,
  MANGA_CANVAS_MAX_SIDE_PX,
  MANGA_CANVAS_READ_EVENT,
  MANGA_CANVAS_REPLY_EVENT,
  MANGA_PAGE_READIED_EVENT,
  MANGA_PLACE_HURRY_EVENT,
  MANGA_READY_PAGE_EVENT,
  MANGA_READY_PAGES_ASK_EVENT,
} from "./canvas-protocol"
import { fetchPageImage } from "./fetch-page-image"

// Runs in the page's own world, on the sites whose reader draws manga on a canvas
// (entrypoints/manga-canvas.content.ts). Such a canvas often can't be read back, for the pictures
// from other origins on it. So this notes what a reader draws, from which files, and hands that
// to the content script, which sends the files as the site served them and the draws to the
// server to put the page together again. Many readers put a page together on a canvas out of
// sight and draw that one: what is noted of a canvas goes along with it.

/**
 * What a draw is from: a file, one per address or per Blob, or, with neither, something that
 * can't be had again, such as a video's frame or what was there before the recorder came.
 */
interface Source {
  id: number
  url: string | null
  blob: Blob | null
}

/** A rectangle of a file, and where it is drawn. In fractions of pixels: `toldAt` rounds them. */
interface Draw extends Omit<MangaCanvasDraw, "source"> {
  source: Source
  /** What is under it shows through. */
  seeThrough?: boolean
  /** It went through a filter, or a clip of another shape than a box: neither is told. */
  rough?: boolean
}

/** A picture as `drawImage` gets it, and the draws it is made of. */
interface Picture {
  width: number
  height: number
  draws: Draw[]
}

/** What a canvas shows. */
interface Recording extends Picture {
  /**
   * Goes up from one canvas to the next, as a script first sizes each or draws on it. A reader is
   * taken to do that in the order of its pages.
   */
  serial: number
  /** What was drawn on it last was this kind of thing: an `<img>`, or another canvas, say. */
  from: string | null
  drawnAt: number
  /** When the drawing began that is still going on. */
  beganAt: number
  /** Runs from a draw until the drawing settled. */
  timer: ReturnType<typeof setTimeout> | undefined
  /** The picture it settled on, until that one is gone. */
  settled: number | null
  /** The number of the picture it shows; undefined until asked for (`pictureOn`). */
  picture: number | null | undefined
}

type Area = readonly [x: number, y: number, width: number, height: number]

/** What a canvas draws through, each null for a shape other than an upright box. */
interface Clipping {
  /** The path being made; undefined while there is nothing of it. */
  path: Area | null | undefined
  /** The clip of each state its reader saved, and of the one it is in; undefined for none. */
  clips: (Area | null | undefined)[]
}

type RecordedCanvas = HTMLCanvasElement | OffscreenCanvas
type RecordedContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
type ReadyPage = HTMLCanvasElement | HTMLImageElement

/** A canvas is drawn once it gets nothing new for this long. */
const SETTLE_MS = 300
/** One that never rests, and shows something that can't be told, is taken as it is after this. */
const RESTLESS_MS = 1000
/** One drawn through a filter or a round clip, after this: a page may be on its way in so. */
const RESTLESS_ROUGH_MS = 3000
/** A page of 1,800 tiles is the most seen; past this, a canvas isn't followed. */
const MAX_DRAWS = 8192
/** The most files a page is put together from. */
const MAX_SOURCES = 32
/** Less than this of a pixel shows nothing. */
const MIN_SIZE = 0.5
/** Pictures drawn from `blob:` addresses that a reader revoked, kept a while to be read. */
const KEPT_REVOKED_URLS = 16
/** The files behind the page's last `blob:` addresses, until a draw holds them. */
const KEPT_BLOBS = 16
/** Pictures whose number is remembered: turned back to after more than this, one gets a new one. */
const KEPT_PICTURES = 512
/** More pages than a reader has ready at a time. */
const KEPT_READY = 64

/** A picture is drawn into this much of a canvas to see whether it is see-through. */
const PROBE = [0, 0, 300, 150] as const

/** One opaque colour: it goes along with a work canvas, to hide what that one is drawn over. */
const PAPER: Source = { id: -1, url: null, blob: null }

/** Whether more than paper is drawn. */
function hasPicture(draws: readonly Draw[]): boolean {
  return draws.some(({ source }) => source !== PAPER)
}

/** What makes a path something else than the one box that `rect` made of it. */
const OTHER_SHAPES = ["lineTo", "arc", "arcTo", "ellipse", "bezierCurveTo", "quadraticCurveTo"]

const NOTHING: Area = [0, 0, 0, 0]

/** What WebGL and WebGPU put something on a canvas with. */
const PAINT_CALLS = [
  "clear",
  "drawArrays",
  "drawElements",
  "drawArraysInstanced",
  "drawElementsInstanced",
  "drawRangeElements",
  "getCurrentTexture",
]

const INSTALLED = Symbol.for("read-frog.manga-canvas-recorder")

function areaOf([x, y, width, height]: readonly number[]): Area {
  // A negative size goes the other way from the same corner; the picture isn't mirrored.
  return [
    Math.min(x!, x! + width!),
    Math.min(y!, y! + height!),
    Math.abs(width!),
    Math.abs(height!),
  ]
}

function overlap([x, y, width, height]: Area, [left, top, w, h]: Area): Area {
  const [startX, startY] = [Math.max(x, left), Math.max(y, top)]
  const endX = Math.min(x + width, left + w)
  const endY = Math.min(y + height, top + h)
  return [startX, startY, Math.max(0, endX - startX), Math.max(0, endY - startY)]
}

/** The part of a draw inside `area` of what it is drawn on. */
function inside(draw: Draw, area: Area): Draw | null {
  const [dx, dy, dw, dh] = overlap(areaOn(draw), area)
  if (!(dw >= MIN_SIZE && dh >= MIN_SIZE)) return null
  const scaleX = draw.sw / draw.dw
  const scaleY = draw.sh / draw.dh
  return {
    source: draw.source,
    seeThrough: draw.seeThrough,
    rough: draw.rough,
    sx: draw.sx + (dx - draw.dx) * scaleX,
    sy: draw.sy + (dy - draw.dy) * scaleY,
    sw: dw * scaleX,
    sh: dh * scaleY,
    dx,
    dy,
    dw,
    dh,
  }
}

function areaOn({ dx, dy, dw, dh }: Draw): Area {
  return [dx, dy, dw, dh]
}

/** What is left of a draw once `area` is wiped. */
function around(draw: Draw, area: Area): Draw[] {
  if (!inside(draw, area)) return [draw]
  const [x, y, width, height] = area
  const { dx, dy, dw, dh } = draw
  const sides: Area[] = [
    [dx, dy, dw, y - dy],
    [dx, y + height, dw, dy + dh - y - height],
    [dx, y, x - dx, height],
    [x + width, y, dx + dw - x - width, height],
  ]
  return sides.flatMap((side) => inside(draw, side) ?? [])
}

function covers(over: Draw, under: Draw): boolean {
  return (
    over.dx <= under.dx + MIN_SIZE &&
    over.dy <= under.dy + MIN_SIZE &&
    over.dx + over.dw >= under.dx + under.dw - MIN_SIZE &&
    over.dy + over.dh >= under.dy + under.dh - MIN_SIZE
  )
}

/** Whether nothing is left of `under` once `over` is drawn. */
function hides(over: Draw, under: Draw): boolean {
  if (!covers(over, under)) return false
  // Drawn again in its place, a see-through one is there once.
  const isAgain = over.source === under.source && over.sx === under.sx && over.sy === under.sy
  return !over.seeThrough || (isAgain && covers(under, over))
}

function isUnder(draw: Draw, parts: readonly Draw[]): boolean {
  // A page may be 1,800 parts, and each is held against every one before it: a plain loop.
  for (const part of parts) if (hides(part, draw)) return true
  return false
}

/** The draws that put the part `from` of a picture at `to`. */
function placed(picture: Picture, from: Area, to: Area): Draw[] {
  const scaleX = to[2] / from[2]
  const scaleY = to[3] / from[3]
  return picture.draws.flatMap((draw) => {
    const part = inside(draw, from)
    if (!part) return []
    part.dx = to[0] + (part.dx - from[0]) * scaleX
    part.dy = to[1] + (part.dy - from[1]) * scaleY
    part.dw *= scaleX
    part.dh *= scaleY
    return [part]
  })
}

/** A picture that is all of one source. */
function whole(source: Source, width: number, height: number): Picture {
  const draw = { source, sx: 0, sy: 0, sw: width, sh: height, dx: 0, dy: 0, dw: width, dh: height }
  return { width, height, draws: [draw] }
}

/** Whole pixels, by where a draw begins and ends: two that meet still do. */
function rounded(start: number, length: number): [start: number, length: number] {
  const first = Math.round(start)
  return [first, Math.max(1, Math.round(start + length) - first)]
}

/** The draws in whole pixels, on a canvas `scale` times the size. */
function toldAt(draws: readonly Draw[], scale: number) {
  return draws.map(({ source, ...draw }) => {
    const [sx, sw] = rounded(draw.sx, draw.sw)
    const [sy, sh] = rounded(draw.sy, draw.sh)
    const [dx, dw] = rounded(draw.dx * scale, draw.dw * scale)
    const [dy, dh] = rounded(draw.dy * scale, draw.dh * scale)
    return { source, sx, sy, sw, sh, dx, dy, dw, dh }
  })
}

/**
 * How much larger than the canvas the page is put together: as large as its files are, for
 * lettering that a small window draws too small to be read, within what the server takes.
 */
function scaleOf({ width, height, draws }: Picture): number {
  const drawnFrom = draws.reduce((sum, draw) => sum + draw.sw * draw.sh, 0)
  const drawn = draws.reduce((sum, draw) => sum + draw.dw * draw.dh, 0)
  return Math.min(
    Math.max(1, Math.sqrt(drawnFrom / drawn)),
    MANGA_CANVAS_MAX_SIDE_PX / Math.max(width, height),
    // A side may be rounded up.
    Math.sqrt(MANGA_CANVAS_MAX_PIXELS / ((width + 1) * (height + 1))),
  )
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}

/**
 * Whether an observer tells of what is still outside the window. One without a margin there tells
 * what the reader sees, and one that leaves a part of the window out how far they are: a site may
 * count either.
 */
function looksAhead({ rootMargin, scrollMargin }: IntersectionObserver): boolean {
  // Not every browser has `scrollMargin`.
  const sides = `${rootMargin} ${scrollMargin ?? ""}`.split(" ").map(Number.parseFloat)
  return sides.some((side) => side > 0) && !sides.some((side) => side < 0)
}

/** Attributes that tell of a picture's size, and not which page it is. */
const SIZES = ["width", "height"]

/** How many pages `other` comes after `page`, by the number their reader gave each of them. */
function numbersApart(page: Element, other: Element): number | null {
  for (const { name, value } of page.attributes) {
    const numbers = [value, other.getAttribute(name) ?? ""]
    if (SIZES.includes(name) || !numbers.every((number) => /^\d+$/.test(number))) continue
    const steps = Number(numbers[1]) - Number(numbers[0])
    if (steps !== 0) return steps
  }
  return null
}

/** Has `note` told of every call of a method, right before the browser does what it says. */
function onCall<Self>(
  prototype: Self | undefined,
  method: string,
  note: (self: Self, args: any) => void,
) {
  const own: unknown = prototype && Reflect.get(prototype, method)
  if (!prototype || typeof own !== "function") return
  Reflect.set(prototype, method, function (this: Self, ...args: unknown[]): unknown {
    try {
      note(this, args)
    } catch {
      // Recording never gets in the reader's way.
    }
    return Reflect.apply(own, this, args)
  })
}

/** Has `note` told of every change of a property, right after the browser made it. */
function onSet<Self extends object>(
  prototype: Self | undefined,
  key: keyof Self & string,
  note: (self: Self) => void,
) {
  const descriptor = prototype && Object.getOwnPropertyDescriptor(prototype, key)
  const get: unknown = Reflect.get(descriptor ?? {}, "get")
  const set: unknown = Reflect.get(descriptor ?? {}, "set")
  if (!descriptor || typeof get !== "function" || typeof set !== "function") return
  Object.defineProperty(prototype, key, {
    ...descriptor,
    set(this: Self, value: unknown) {
      Reflect.apply(set, this, [value])
      try {
        note(this)
      } catch {}
    },
    get(this: Self): unknown {
      return Reflect.apply(get, this, [])
    },
  })
}

export function installMangaCanvasRecorder(): void {
  const page = window as unknown as Record<symbol, boolean>
  if (page[INSTALLED]) return
  page[INSTALLED] = true

  const late = document.readyState !== "loading"
  const recordings = new WeakMap<RecordedCanvas, Recording>()
  const pictures = new Map<string, number>()
  let nextPicture = 0
  let nextSource = 0
  const sourcesByUrl = new Map<string, Source>()
  const sourcesByBlob = new WeakMap<Blob, Source>()
  const bitmaps = new WeakMap<ImageBitmap, Picture>()
  const drawnBlobUrls = new Set<string>()
  const keptRevokedUrls: string[] = []
  // A reader may revoke a picture's address as soon as the picture loaded, before it draws it:
  // the file is kept from when the address is made, and a draw from the address holds it.
  const blobsByUrl = new Map<string, Blob>()

  // Older browsers have no canvas without an element.
  const { OffscreenCanvas, OffscreenCanvasRenderingContext2D, ImageBitmapRenderingContext } =
    window as Partial<typeof globalThis>

  const originalCreate = URL.createObjectURL.bind(URL)
  const originalRevoke = URL.revokeObjectURL.bind(URL)
  const originalFetch = window.fetch.bind(window)
  const originalDraw = Reflect.get(CanvasRenderingContext2D.prototype, "drawImage") as Function

  /** The observers that look ahead (`looksAhead`), and what each of them watches. */
  const callbacks = new WeakMap<IntersectionObserver, IntersectionObserverCallback>()
  const watchedBy = new WeakMap<IntersectionObserver, WeakSet<Element>>()
  const observersOf = new WeakMap<Element, Set<IntersectionObserver>>()
  /**
   * The canvases whose reader was told to draw them, and hasn't yet, and the places where it was
   * told to put a picture.
   */
  const hurried = new WeakSet<Element>()

  const clippings = new WeakMap<RecordedCanvas, Clipping>()
  const seeThrough = new WeakMap<Source, boolean>()

  /**
   * The pages its reader has ready out of the document, to put there as they are turned to. It lets
   * go of some that are never shown, and those aren't held here either.
   */
  const readyPages = new Set<WeakRef<ReadyPage>>()
  /** Those that were done once, in the document or out of it. */
  const donePages = new WeakSet<ReadyPage>()
  /** What the content script may ask of a canvas. */
  const answers: [event: string, listener: (request: Event) => void][] = []
  let nextSerial = 0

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

  /** Something that can't be had again. */
  function unknownSource(): Source {
    return { id: nextSource++, url: null, blob: null }
  }

  function sourceForUrl(url: string): Source {
    let source = sourcesByUrl.get(url)
    if (!source) {
      source = { id: nextSource++, url, blob: null }
      sourcesByUrl.set(url, source)
      // Bounded: a long session on a reader passes through thousands of addresses.
      if (sourcesByUrl.size > 512) sourcesByUrl.delete(sourcesByUrl.keys().next().value!)
    }
    return source
  }

  function sourceForBlob(blob: Blob): Source {
    let source = sourcesByBlob.get(blob)
    if (!source) {
      source = { id: nextSource++, url: null, blob }
      sourcesByBlob.set(blob, source)
    }
    return source
  }

  /** The file an `<img>` shows. */
  function sourceOfImage(url: string): Source {
    if (!url.startsWith("blob:")) return sourceForUrl(url)
    const blob = blobsByUrl.get(url)
    if (blob) return sourceForBlob(blob)
    drawnBlobUrls.add(url)
    if (drawnBlobUrls.size > 512) drawnBlobUrls.delete(drawnBlobUrls.values().next().value!)
    return sourceForUrl(url)
  }

  function isCanvas(image: unknown): image is RecordedCanvas {
    return (
      image instanceof HTMLCanvasElement || (!!OffscreenCanvas && image instanceof OffscreenCanvas)
    )
  }

  /**
   * What `image` is as something to draw, now; null when there is nothing in it yet. One whose
   * size can't be told (a video, say) is taken to be as large as `room`.
   */
  function pictureOf(image: unknown, room: Omit<Picture, "draws">): Picture | null {
    if (image instanceof HTMLImageElement) {
      const url = image.currentSrc || image.src
      if (!url || !image.naturalWidth) return null
      return whole(sourceOfImage(url), image.naturalWidth, image.naturalHeight)
    }
    if (isCanvas(image)) {
      const { width, height } = image
      const recording = recordings.get(image)
      if (recording?.width === width && recording.height === height) {
        return { width, height, draws: recording.draws }
      }
      return whole(unknownSource(), width, height)
    }
    if (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap) {
      let picture = bitmaps.get(image)
      if (!picture) {
        // Made by a worker, say, or flipped. It never changes: drawn again, it is the same picture.
        picture = whole(unknownSource(), image.width, image.height)
        bitmaps.set(image, picture)
      }
      return picture
    }
    return whole(unknownSource(), room.width, room.height)
  }

  function recordingOf(canvas: RecordedCanvas): Recording {
    const { width, height } = canvas
    let recording = recordings.get(canvas)
    if (!recording) {
      // One without an element is made for a page and let go: it isn't from before the recorder.
      const seen = !late || !(canvas instanceof HTMLCanvasElement)
      recording = {
        width,
        height,
        serial: nextSerial++,
        from: null,
        draws: seen ? [] : whole(unknownSource(), width, height).draws,
        drawnAt: 0,
        beganAt: 0,
        timer: undefined,
        settled: null,
        picture: undefined,
      }
      recordings.set(canvas, recording)
    } else if (recording.width !== width || recording.height !== height) {
      Object.assign(recording, { width, height, draws: [], picture: undefined })
    }
    return recording
  }

  /** Where `area` comes out on the canvas, and whether it is neither turned nor mirrored there. */
  function landing(context: RecordedContext, [x, y, width, height]: Area): [Area, boolean] {
    const { a, b, c, d, e, f } = context.getTransform()
    if (b === 0 && c === 0 && a > 0 && d > 0) {
      return [[a * x + e, d * y + f, a * width, d * height], true]
    }
    const corners = [x, x + width].flatMap((left): [number, number][] => [
      [left, y],
      [left, y + height],
    ])
    const xs = corners.map(([left, top]) => a * left + c * top + e)
    const ys = corners.map(([left, top]) => b * left + d * top + f)
    const [left, top] = [Math.min(...xs), Math.min(...ys)]
    return [[left, top, Math.max(...xs) - left, Math.max(...ys) - top], false]
  }

  function clippingOf(canvas: RecordedCanvas): Clipping {
    let clipping = clippings.get(canvas)
    if (!clipping) clippings.set(canvas, (clipping = { path: undefined, clips: [undefined] }))
    return clipping
  }

  /** What a clip leaves of `area` of `canvas`; null when that can't be told. */
  function unclipped(canvas: RecordedCanvas, area: Area): Area | null {
    const clip = clippings.get(canvas)?.clips.at(-1)
    return clip === undefined ? area : clip && overlap(clip, area)
  }

  /**
   * Whether a draw covers most of a canvas that has something on it: the next page, or a picture
   * laid over this one to keep it from being saved.
   */
  function isOverPage(canvas: RecordedCanvas, { dw, dh }: Draw): boolean {
    const isMost = dw * dh > (canvas.width * canvas.height) / 2
    return isMost && hasPicture(recordingOf(canvas).draws)
  }

  /**
   * Whether what is under `image` shows through most of it. No for one that can't be read, being
   * another origin's.
   */
  function isSeeThrough(image: unknown, source: Source): boolean {
    const known = seeThrough.get(source)
    if (known !== undefined || !(source.url ?? source.blob)) return known === true
    let opaque = 0
    let looked = 0
    try {
      const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!
      Reflect.apply(originalDraw, probe, [image, ...PROBE])
      const { data } = probe.getImageData(...PROBE)
      for (let alpha = 3; alpha < data.length; alpha += 4) if (data[alpha] === 255) opaque++
      looked = data.length / 4
    } catch {}
    seeThrough.set(source, opaque < looked / 2)
    return opaque < looked / 2
  }

  /** `canvas` shows something else now. */
  function changed(canvas: RecordedCanvas, recording: Recording, draws: Draw[]) {
    recording.draws = draws
    recording.picture = undefined
    if (!(canvas instanceof HTMLCanvasElement)) return
    if (hasPicture(draws)) hurried.delete(canvas)
    recording.drawnAt = performance.now()
    if (recording.timer !== undefined) return
    recording.beganAt = recording.drawnAt
    recording.timer = setTimeout(() => settle(canvas, recording, null))
  }

  /**
   * Looks whether the drawing is done, right after it began and again until it is; `before` is
   * what the last look saw. It tells the content script when it is, and before that when the
   * page that was there is gone, whose translation is still over it.
   */
  function settle(canvas: HTMLCanvasElement, recording: Recording, before: number | null) {
    const now = performance.now()
    const quietFor = now - recording.drawnAt
    const picture = pictureOn(canvas)
    // A reader that draws every frame never goes quiet: its page is done when its number stays the
    // same. One that can't be told has none, and a rough one keeps it all the while it is turned to.
    const rough = recording.draws.some((draw) => draw.rough)
    const restlessFor = now - recording.beganAt
    const done =
      quietFor >= SETTLE_MS ||
      (picture !== null && !rough
        ? picture === before
        : restlessFor >= (rough ? RESTLESS_ROUGH_MS : RESTLESS_MS))
    recording.timer = done
      ? undefined
      : setTimeout(() => settle(canvas, recording, picture), Math.ceil(SETTLE_MS - quietFor))
    if (!done && (recording.settled === null || recording.settled === picture)) return
    recording.settled = done ? picture : null
    canvas.dispatchEvent(
      new CustomEvent(MANGA_CANVAS_DRAWN_EVENT, { bubbles: true, composed: true }),
    )
    if (recording.settled !== null) keepReady(canvas)
  }

  /** `added` comes over what `canvas` shows; what is wholly under a part of it is gone. */
  function drawOver(canvas: RecordedCanvas, added: Draw[]) {
    const recording = recordingOf(canvas)
    const shown = added.flatMap((draw) => inside(draw, [0, 0, canvas.width, canvas.height]) ?? [])
    // A draw that leaves nothing on the canvas, such as the 1×1 picture some readers draw at
    // (-1, -1) to mark it, doesn't belong to the page.
    if (shown.length === 0) return
    // A reader may draw a page again and again in one place, to fade it in: that leaves what one
    // round of draws does, and is the same picture.
    let { draws } = recording
    if (draws.some((draw) => isUnder(draw, shown))) {
      draws = draws.filter((draw) => !isUnder(draw, shown))
    }
    for (const draw of shown) {
      if (draw.source === PAPER) draws = draws.flatMap((under) => around(under, areaOn(draw)))
      draws.push(draw)
    }
    if (draws.length > MAX_DRAWS) {
      draws = whole(unknownSource(), canvas.width, canvas.height).draws
    }
    changed(canvas, recording, draws)
  }

  /** Nothing of what `canvas` showed is left in `area`. */
  function wipe(canvas: RecordedCanvas, area: Area = [0, 0, canvas.width, canvas.height]) {
    const recording = recordingOf(canvas)
    changed(
      canvas,
      recording,
      recording.draws.flatMap((draw) => around(draw, area)),
    )
  }

  /** `canvas` is as good as new. */
  function startOver(canvas: RecordedCanvas) {
    clippings.delete(canvas)
    wipe(canvas)
  }

  /** All of `area` is of one source. */
  function cover(canvas: RecordedCanvas, area: Area, source: Source) {
    const all: Area = [0, 0, area[2], area[3]]
    drawOver(canvas, placed(whole(source, area[2], area[3]), all, area))
  }

  /** `canvas` shows something that can't be told. */
  function paintOver(canvas: RecordedCanvas) {
    const unknown = whole(unknownSource(), canvas.width, canvas.height)
    changed(canvas, recordingOf(canvas), unknown.draws)
  }

  /** What `canvas` shows, when all of it can be had again. */
  function toldBy(canvas: HTMLCanvasElement): Picture | null {
    const recording = recordings.get(canvas)
    if (!recording) return null
    const { width, height } = recording
    if (width !== canvas.width || height !== canvas.height) return null
    const draws = recording.draws.filter(({ source }) => source !== PAPER)
    const sources = new Set(draws.map((draw) => draw.source))
    if (sources.size === 0 || sources.size > MAX_SOURCES) return null
    const isTold = [...sources].every((source) => source.url !== null || source.blob)
    return isTold ? { width, height, draws } : null
  }

  /** The number of the picture `canvas` shows (`MangaCanvasState`). */
  function pictureOn(canvas: HTMLCanvasElement): number | null {
    const recording = recordings.get(canvas)
    const told = toldBy(canvas)
    if (!recording || !told) return null
    if (recording.picture !== undefined) return recording.picture
    const draws = toldAt(told.draws, 1).map(({ source, ...draw }) =>
      [source.id, ...Object.values(draw)].join(" "),
    )
    const drawn = Sha256Hex(`${told.width}x${told.height} ${draws.join()}`)
    let picture = pictures.get(drawn)
    if (picture === undefined) {
      picture = nextPicture++
      pictures.set(drawn, picture)
      if (pictures.size > KEPT_PICTURES) pictures.delete(pictures.keys().next().value!)
    }
    recording.picture = picture
    return picture
  }

  const { IntersectionObserver: Observer } = window as Partial<typeof globalThis>
  if (Observer) {
    window.IntersectionObserver = new Proxy(Observer, {
      construct(target, args: [IntersectionObserverCallback], newTarget) {
        const observer = Reflect.construct(target, args, newTarget) as IntersectionObserver
        if (looksAhead(observer)) callbacks.set(observer, args[0])
        return observer
      },
    })
  }
  onCall(Observer?.prototype, "observe", (observer, [element]: [Element]) => {
    if (!callbacks.has(observer)) return
    watchedBy.set(observer, (watchedBy.get(observer) ?? new WeakSet()).add(element))
    observersOf.set(element, (observersOf.get(element) ?? new Set()).add(observer))
  })
  onCall(Observer?.prototype, "unobserve", (observer, [element]: [Element]) => {
    watchedBy.get(observer)?.delete(element)
  })
  onCall(Observer?.prototype, "disconnect", (observer) => {
    watchedBy.delete(observer)
  })

  /**
   * Has the reader draw `canvas` now, if it is one that draws a page as the window comes near it:
   * its own observers of the canvas, or of a box around it alone, are told that it did.
   */
  function hurry(canvas: HTMLCanvasElement) {
    if (hasPicture(recordings.get(canvas)?.draws ?? [])) return
    const boxes: Element[] = []
    for (let box: Element | null = canvas; box; box = box.parentElement) {
      if (box.querySelectorAll("canvas").length > 1) break
      boxes.push(box)
    }
    tellReader(canvas, boxes)
  }

  /** Has the reader put a page's picture in `place`, if it does as the window comes near it. */
  function hurryPlace(place: Element) {
    tellReader(place, [place])
  }

  /**
   * Tells the reader's own observers of `boxes` that the window is near: for a place once, for a canvas
   * once until it is drawn, and again after its reader emptied it.
   */
  function tellReader(target: Element, boxes: Element[]) {
    const watching = boxes.flatMap((box) =>
      [...(observersOf.get(box) ?? [])]
        .filter((observer) => watchedBy.get(observer)?.has(box))
        .map((observer) => ({ observer, box })),
    )
    // Its reader may only watch it later.
    if (watching.length === 0 || hurried.has(target)) return
    hurried.add(target)
    for (const { observer, box } of watching) tellNear(observer, box)
  }

  function tellNear(observer: IntersectionObserver, target: Element) {
    const rect = target.getBoundingClientRect()
    const entry = {
      target,
      isIntersecting: true,
      intersectionRatio: 1,
      boundingClientRect: rect,
      intersectionRect: rect,
      rootBounds: null,
      time: performance.now(),
    } as IntersectionObserverEntry
    callbacks.get(observer)?.call(observer, [entry], observer)
  }

  /** `done` shows its page: kept in mind where it isn't in the document, in which it would be found. */
  function keepReady(done: ReadyPage) {
    if (donePages.has(done)) return
    donePages.add(done)
    if (done.isConnected) return
    readyPages.add(new WeakRef(done))
    if (readyPages.size > KEPT_READY) readyPages.delete(readyPages.values().next().value!)
    // What is asked of a canvas comes by way of the document, and this one has no way to it yet.
    for (const [event, listener] of done instanceof HTMLCanvasElement ? answers : []) {
      done.addEventListener(event, (request) => {
        if (!done.isConnected) listener(request)
      })
    }
    document.dispatchEvent(new CustomEvent(MANGA_PAGE_READIED_EVENT))
  }

  /** How many canvases `other` comes after `shown` (`serial`); null if they aren't drawn alike. */
  function canvasesApart(shown: HTMLCanvasElement, other: HTMLCanvasElement): number | null {
    const [one, next] = [recordings.get(shown), recordings.get(other)]
    // A reader may put its pages together on one canvas, and draw that on the one it shows.
    return one && next && one.from === next.from ? next.serial - one.serial : null
  }

  /** The next pages after `shown` that are ready, `count` at most. */
  function readyAfter(shown: Element, count: number): ReadyPage[] {
    const after: { ready: ReadyPage; steps: number }[] = []
    for (const ref of readyPages) {
      const ready = ref.deref()
      // One that was shown is no page to come, though its reader takes it out again.
      if (!ready || ready.isConnected) {
        readyPages.delete(ref)
        continue
      }
      let steps: number | null = null
      if (shown instanceof HTMLCanvasElement && ready instanceof HTMLCanvasElement) {
        steps = canvasesApart(shown, ready)
      } else if (shown instanceof HTMLImageElement && ready instanceof HTMLImageElement) {
        steps = numbersApart(shown, ready)
        // After a jump back, the pages further on may still be there.
        if (steps !== null && steps > count) steps = null
      }
      if (steps !== null && steps > 0) after.push({ ready, steps })
    }
    return after
      .sort((one, two) => one.steps - two.steps)
      .slice(0, count)
      .map(({ ready }) => ready)
  }

  const contexts = [
    CanvasRenderingContext2D.prototype,
    OffscreenCanvasRenderingContext2D?.prototype,
  ] as (RecordedContext | undefined)[]
  for (const prototype of contexts) {
    onCall(prototype, "drawImage", (context, [image, ...place]: [unknown, ...number[]]) => {
      const { canvas, globalAlpha, globalCompositeOperation: mode } = context
      const picture = pictureOf(image, canvas)
      if (!picture || globalAlpha === 0) return
      const { width, height } = picture
      const from = place.length >= 8 ? areaOf(place) : ([0, 0, width, height] as const)
      const [x, y, w = width, h = height] = place.slice(place.length >= 8 ? 4 : 0)
      const [to, upright] = landing(context, areaOf([x!, y!, w, h]))
      if (!from[2] || !from[3] || !to[2] || !to[3]) return
      if (!upright || !/^(?:source-over|copy)$/.test(mode)) {
        // Turned, or mixed with what is there: the contract has no draw for it.
        cover(canvas, unclipped(canvas, to) ?? to, unknownSource())
        return
      }
      if (mode === "copy") {
        const all: Area = [0, 0, canvas.width, canvas.height]
        wipe(canvas, unclipped(canvas, all) ?? all)
      }
      const clip = unclipped(canvas, to)
      const draws = placed(picture, from, to).flatMap((draw) => inside(draw, clip ?? to) ?? [])
      // Not every browser has filters.
      const { filter = "none" } = context as { filter?: string }
      if (!clip || filter !== "none") for (const draw of draws) draw.rough = true
      const [draw] = draws
      if (draws.length === 1 && !isCanvas(image) && isOverPage(canvas, draw!)) {
        draw!.seeThrough = isSeeThrough(image, draw!.source)
      }
      recordingOf(canvas).from = Object.prototype.toString.call(image)
      drawOver(canvas, draws)
    })
    onCall(
      prototype,
      "putImageData",
      (context, [data, x, y, ...dirty]: [ImageData, ...number[]]) => {
        const [left = 0, top = 0, width = data.width, height = data.height] = dirty
        const area = areaOf([x! + left, y! + top, width, height])
        wipe(context.canvas, area)
        cover(context.canvas, area, unknownSource())
      },
    )
    onCall(prototype, "clearRect", (context, area: number[]) => {
      const { canvas } = context
      const [cleared, upright] = landing(context, areaOf(area))
      const clip = unclipped(canvas, cleared)
      if (upright && clip) wipe(canvas, clip)
    })
    onCall(prototype, "fillRect", (context, area: number[]) => {
      const { canvas, fillStyle, globalAlpha, globalCompositeOperation } = context
      // An opaque colour reads "#rrggbb"; a shadow or a dimmed page leaves the page to be seen.
      const opaque = typeof fillStyle === "string" && fillStyle.startsWith("#")
      if (!opaque || globalAlpha < 1 || globalCompositeOperation !== "source-over") return
      const [filled, upright] = landing(context, areaOf(area))
      const clip = unclipped(canvas, filled)
      if (upright && clip) cover(canvas, clip, PAPER)
    })
    onCall(prototype, "beginPath", ({ canvas }) => {
      clippingOf(canvas).path = undefined
    })
    // Rounded corners take nothing of a page that matters.
    for (const shape of ["rect", "roundRect"]) {
      onCall(prototype, shape, (context, area: number[]) => {
        const clipping = clippingOf(context.canvas)
        const [box, upright] = landing(context, areaOf(area))
        clipping.path = clipping.path === undefined && upright ? box : null
      })
    }
    for (const shape of OTHER_SHAPES) {
      onCall(prototype, shape, ({ canvas }) => {
        clippingOf(canvas).path = null
      })
    }
    onCall(prototype, "clip", ({ canvas }, [path]: [unknown]) => {
      const { path: made, clips } = clippingOf(canvas)
      // An empty path leaves nothing to draw on; another than the one being made can't be told.
      const box = typeof path === "object" ? null : made === undefined ? NOTHING : made
      clips[clips.length - 1] = box && unclipped(canvas, box)
    })
    onCall(prototype, "save", ({ canvas }) => {
      const { clips } = clippingOf(canvas)
      clips.push(clips.at(-1))
    })
    onCall(prototype, "restore", ({ canvas }) => {
      const { clips } = clippingOf(canvas)
      if (clips.length > 1) clips.pop()
    })
    onCall(prototype, "reset", ({ canvas }) => startOver(canvas))
  }

  onCall(
    ImageBitmapRenderingContext?.prototype,
    "transferFromImageBitmap",
    ({ canvas }, [bitmap]: [ImageBitmap | null]) => {
      const picture = bitmap && pictureOf(bitmap, canvas)
      wipe(canvas)
      if (!picture) return
      const { width, height } = picture
      const all: Area = [0, 0, canvas.width, canvas.height]
      drawOver(canvas, placed(picture, [0, 0, width, height], all))
    },
  )

  // What these paint can't be told, only when they do.
  for (const name of ["WebGLRenderingContext", "WebGL2RenderingContext", "GPUCanvasContext"]) {
    const context = Reflect.get(window, name) as
      | { prototype: { canvas: RecordedCanvas } }
      | undefined
    for (const method of PAINT_CALLS) {
      onCall(context?.prototype, method, ({ canvas }) => paintOver(canvas))
    }
  }
  // From here on a worker may paint it.
  onCall(HTMLCanvasElement.prototype, "transferControlToOffscreen", (canvas) => paintOver(canvas))
  // Set as attributes, as React does, its sizes clear a canvas too.
  onCall(HTMLCanvasElement.prototype, "setAttribute", (canvas, [name]: [unknown]) => {
    if (/^(?:width|height)$/i.test(String(name))) startOver(canvas)
  })

  for (const prototype of [HTMLCanvasElement.prototype, OffscreenCanvas?.prototype]) {
    // Setting a canvas's size, even to the size it has, clears it.
    for (const key of ["width", "height"] as const) {
      onSet<RecordedCanvas>(prototype, key, startOver)
    }
  }

  // A reader may make a file of each page it put together, and show that in an `<img>`.
  onSet<HTMLImageElement>(HTMLImageElement.prototype, "src", (image) => {
    if (!image.src.startsWith("blob:")) return
    image.addEventListener("load", () => keepReady(image), { once: true })
  })

  /** What `createImageBitmap(image, …)` makes, once it made it. */
  function pictureOfBitmap(
    image: unknown,
    rest: unknown[],
  ): ((bitmap: ImageBitmap) => Picture) | null {
    const options = rest.find(
      (value): value is ImageBitmapOptions => typeof value === "object" && value !== null,
    )
    if (options?.imageOrientation === "flipY") return null
    const crop = rest.length >= 4 ? areaOf(rest as number[]) : null
    if (!(image instanceof Blob)) {
      const picture = pictureOf(image, { width: 1, height: 1 })
      if (!picture) return null
      const from = crop ?? ([0, 0, picture.width, picture.height] as const)
      // As it is now: a canvas goes on being drawn on.
      const now = { ...picture, draws: [...picture.draws] }
      return ({ width, height }) => ({
        width,
        height,
        draws: placed(now, from, [0, 0, width, height]),
      })
    }
    const resized = options?.resizeWidth !== undefined || options?.resizeHeight !== undefined
    // A file's size shows only in what is made of it, and not once that is resized.
    if (resized && !crop) return null
    const source = sourceForBlob(image)
    return ({ width, height }) => {
      const from = crop ?? ([0, 0, width, height] as const)
      const file = whole(source, from[0] + from[2], from[1] + from[3])
      return { width, height, draws: placed(file, from, [0, 0, width, height]) }
    }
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
        const made = pictureOfBitmap(image, rest)
        if (made) {
          void promise.then(
            (bitmap) => bitmaps.set(bitmap, made(bitmap)),
            () => {},
          )
        }
      } catch {}
      return promise
    }
  }

  if (OffscreenCanvas && typeof OffscreenCanvas.prototype.transferToImageBitmap === "function") {
    const transfer = Reflect.get(OffscreenCanvas.prototype, "transferToImageBitmap") as Function
    OffscreenCanvas.prototype.transferToImageBitmap = function (this: OffscreenCanvas) {
      const bitmap = Reflect.apply(transfer, this, []) as ImageBitmap
      try {
        const picture = pictureOf(this, this)
        if (picture) bitmaps.set(bitmap, picture)
        // Its picture went with the bitmap.
        wipe(this)
      } catch {}
      return bitmap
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
      const blob = source.blob ?? (await fetchPageImage(source.url!, originalFetch))
      return { base64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())), url: null }
    } catch {
      // Another origin's file without CORS: the extension may fetch it itself.
      return { base64: null, url: source.url?.startsWith("http") ? source.url : null }
    }
  }

  function stateOf(canvas: HTMLCanvasElement): MangaCanvasState {
    const recording = recordings.get(canvas)
    const picture = pictureOn(canvas)
    return {
      drawing:
        recording?.timer !== undefined && (picture === null || picture !== recording.settled),
      picture,
      exact: !recording?.draws.some((draw) => draw.rough),
      late,
    }
  }

  async function recipeOf(canvas: HTMLCanvasElement): Promise<MangaCanvasRecipe | null> {
    const recording = toldBy(canvas)
    if (!recording) return null
    const scale = scaleOf(recording)
    const sources: Source[] = []
    const draws: MangaCanvasDraw[] = toldAt(recording.draws, scale).map(({ source, ...draw }) => {
      let index = sources.indexOf(source)
      if (index === -1) index = sources.push(source) - 1
      return { source: index, ...draw }
    })
    const width = Math.round(recording.width * scale)
    const height = Math.round(recording.height * scale)
    return { width, height, sources: await Promise.all(sources.map(readSource)), draws }
  }

  /** Has `act` done for what the content script dispatches `event` on, with the detail. */
  function hear(event: string, act: (element: Element, detail: string) => void) {
    const listener = (request: Event) => {
      const element = request.composedPath()[0]
      const { detail } = request as CustomEvent<unknown>
      if (element instanceof Element && typeof detail === "string") act(element, detail)
    }
    document.addEventListener(event, listener, true)
    return listener
  }

  function answer(event: string, reply: (canvas: HTMLCanvasElement, id: string) => void) {
    const listener = hear(event, (canvas, id) => {
      if (canvas instanceof HTMLCanvasElement) reply(canvas, id)
    })
    answers.push([event, listener])
  }

  function send(reply: MangaCanvasReply) {
    document.dispatchEvent(
      new CustomEvent(MANGA_CANVAS_REPLY_EVENT, { detail: JSON.stringify(reply) }),
    )
  }

  answer(MANGA_CANVAS_LOOK_EVENT, (canvas, id) => send({ id, state: stateOf(canvas) }))
  answer(MANGA_CANVAS_HURRY_EVENT, hurry)
  answer(MANGA_CANVAS_READ_EVENT, (canvas, id) => {
    void recipeOf(canvas)
      .catch(() => null)
      .then((recipe) => send({ id, recipe }))
  })
  hear(MANGA_PLACE_HURRY_EVENT, hurryPlace)
  hear(MANGA_READY_PAGES_ASK_EVENT, (shown, count) => {
    for (const ready of readyAfter(shown, Number(count))) {
      document.dispatchEvent(new MouseEvent(MANGA_READY_PAGE_EVENT, { relatedTarget: ready }))
    }
  })
}
