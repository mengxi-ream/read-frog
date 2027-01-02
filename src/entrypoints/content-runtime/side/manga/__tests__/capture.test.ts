// @vitest-environment jsdom
import { MANGA_MAX_PIXELS, MANGA_MAX_SIDE_PX } from "@read-frog/api-contract"
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"
import {
  MANGA_CANVAS_DRAWN_EVENT,
  MANGA_CANVAS_MAX_PIXELS,
  MANGA_CANVAS_MAX_SIDE_PX,
  MANGA_PAGE_READIED_EVENT,
} from "@/utils/manga/canvas-protocol"
import { installMangaCanvasRecorder } from "@/utils/manga/canvas-recorder"
import { MANGA_IMAGE_ACCEPT } from "@/utils/manga/protocol"
import { captureMangaPage, hurryPictures, lookAtPage, shownKey } from "../capture"
import { hurryPlacesAfter } from "../empty-places"
import { readyPagesAfter } from "../ready-pages"

const { sendMessageMock, whileLetReadMock } = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(type: string, data?: unknown) => Promise<unknown>>(),
  whileLetReadMock: vi.fn<() => Promise<Response | null>>(),
}))

vi.mock("@/utils/message", () => ({ sendMessage: sendMessageMock }))
vi.mock("../read-leave", () => ({ whileLetRead: whileLetReadMock }))

// ------------------------------------------------------------------ canvases, which jsdom hasn't

/** What each canvas shows, as the pictures drawn on it; nothing on a blank one. */
let shown = new WeakMap<object, string>()
/** The canvases with another origin's pictures on them, which can't be read back. */
let tainted = new WeakSet<object>()

type Canvas = HTMLCanvasElement | OffscreenCanvas

/** The class anew for every test: the recorder wraps its methods. */
function createContextClass() {
  return class {
    globalCompositeOperation = "source-over"
    globalAlpha = 1
    filter = "none"
    fillStyle: string | object = "#000000"
    transform = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
    constructor(readonly canvas: Canvas) {}
    getTransform() {
      return this.transform
    }
    clearRect(..._area: number[]) {
      shown.delete(this.canvas)
    }
    fillRect(..._area: number[]) {}
    save() {}
    restore() {}
    beginPath() {}
    rect(..._area: number[]) {}
    arc(..._shape: number[]) {}
    clip() {}
    /** All see-through where only a picture named so was drawn. */
    getImageData(_x: number, _y: number, width: number, height: number) {
      if (tainted.has(this.canvas)) throw new DOMException("Tainted", "SecurityError")
      const alpha = shown.get(this.canvas)?.includes("see-through") ? 0 : 255
      return { data: new Uint8ClampedArray(width * height * 4).fill(alpha) }
    }
    putImageData(_data: { width: number; height: number }, ..._place: number[]) {
      shown.set(this.canvas, "pixels")
    }
    transferFromImageBitmap(bitmap: object) {
      shown.set(this.canvas, shown.get(bitmap) ?? "")
      if (tainted.has(bitmap)) tainted.add(this.canvas)
    }
    drawImage(image: object, ..._place: number[]) {
      if (image === this.canvas) {
        // One pixel of it all over it.
        if (shown.get(this.canvas)) shown.set(this.canvas, "one colour")
        return
      }
      if (image instanceof HTMLImageElement) {
        shown.set(this.canvas, `${shown.get(this.canvas) ?? ""}${image.src};`)
        if (image.crossOrigin === null) tainted.add(this.canvas)
        return
      }
      if (image instanceof HTMLVideoElement) shown.set(this.canvas, "a frame")
      if (shown.has(image)) shown.set(this.canvas, shown.get(image)!)
      if (tainted.has(image)) tainted.add(this.canvas)
    }
  }
}

let Context = createContextClass()

/** Paints without saying what. */
function createWebGLClass() {
  return class {
    constructor(readonly canvas: Canvas) {}
    drawArrays() {
      shown.set(this.canvas, `${shown.get(this.canvas) ?? ""}painted;`)
    }
  }
}

let WebGL = createWebGLClass()

class Bitmap {
  constructor(
    readonly width: number,
    readonly height: number,
    from: object,
  ) {
    if (shown.has(from)) shown.set(this, shown.get(from)!)
    if (tainted.has(from)) tainted.add(this)
  }
}

function createOffscreenClasses() {
  const OffscreenContext = createContextClass()
  class Offscreen {
    #width: number
    #height: number
    constructor(width: number, height: number) {
      this.#width = width
      this.#height = height
    }
    get width() {
      return this.#width
    }
    set width(width) {
      this.#width = width
    }
    get height() {
      return this.#height
    }
    set height(height) {
      this.#height = height
    }
    getContext() {
      return new OffscreenContext(this as unknown as OffscreenCanvas)
    }
    transferToImageBitmap() {
      return new Bitmap(this.#width, this.#height, this)
    }
  }
  return { OffscreenContext, Offscreen }
}

function canvasOf(width = 800, height = 1200) {
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  document.body.append(canvas)
  return canvas
}

/** A picture of the site's, `readable` where the site asked for it with `crossorigin`. */
function picture(name: string, { width = 800, height = 1200, readable = false } = {}) {
  const image = document.createElement("img")
  image.src = `https://img.manga.example/${name}`
  if (readable) image.crossOrigin = "anonymous"
  Object.defineProperties(image, {
    naturalWidth: { value: width },
    naturalHeight: { value: height },
    complete: { value: true, configurable: true },
  })
  return image
}

/** As the site's reader has it, past the recorder. */
function contextOf(canvas: Canvas) {
  return canvas.getContext("2d") as unknown as InstanceType<typeof Context>
}

function draw(canvas: Canvas, image: object, ...place: number[]) {
  contextOf(canvas).drawImage(image, ...place)
}

/** The top and bottom halves of a page, from one file each. */
function drawHalf(canvas: Canvas, half: 0 | 1, page = 1) {
  const file = picture(`p${page}-${half}.jpg`, { height: 600 })
  draw(canvas, file, 0, 0, 800, 600, 0, half * 600, 800, 600)
}

function drawPage(canvas: Canvas, page: number) {
  drawHalf(canvas, 0, page)
  drawHalf(canvas, 1, page)
}

const fileUrl = (name: string) => `file of https://img.manga.example/${name}`
/** A picture's file as it is sent. */
const fileOf = (name: string) => base64(fileUrl(`${name}.jpg`))

/** What the server is to put page `page` of `drawPage` together from. */
function halvesOf(page: number) {
  const place = { sx: 0, sy: 0, sw: 800, sh: 600, dx: 0, dw: 800, dh: 600 }
  return {
    kind: "canvas",
    width: 800,
    height: 1200,
    sources: [fileOf(`p${page}-0`), fileOf(`p${page}-1`)],
    draws: [
      { source: 0, ...place, dy: 0 },
      { source: 1, ...place, dy: 600 },
    ],
  }
}

// ------------------------------------------------------------------ the recorder in the page

const listeners: [string, EventListenerOrEventListenerObject, boolean][] = []

function installRecorder({ late = false } = {}) {
  Object.defineProperty(document, "readyState", {
    configurable: true,
    get: () => (late ? "complete" : "loading"),
  })
  const add = document.addEventListener.bind(document)
  const spy = vi.spyOn(document, "addEventListener")
  spy.mockImplementation((type, listener, options) => {
    listeners.push([type, listener, options === true])
    add(type, listener, options)
  })
  installMangaCanvasRecorder()
  spy.mockRestore()
}

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()

beforeEach(() => {
  vi.useFakeTimers()
  shown = new WeakMap()
  tainted = new WeakSet()
  Context = createContextClass()
  vi.stubGlobal("CanvasRenderingContext2D", Context)
  vi.stubGlobal("ImageBitmapRenderingContext", Context)
  WebGL = createWebGLClass()
  vi.stubGlobal("WebGL2RenderingContext", WebGL)
  const { OffscreenContext, Offscreen } = createOffscreenClasses()
  vi.stubGlobal("OffscreenCanvasRenderingContext2D", OffscreenContext)
  vi.stubGlobal("OffscreenCanvas", Offscreen)
  vi.stubGlobal("ImageBitmap", Bitmap)
  vi.stubGlobal("createImageBitmap", async (from: Canvas) => {
    return new Bitmap(from.width, from.height, from)
  })
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    return new Context(this) as never
  })
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    if (tainted.has(this)) throw new DOMException("Tainted", "SecurityError")
    return `data:image/png,${shown.get(this) ?? ""}`
  })
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    callback: BlobCallback,
  ) {
    if (tainted.has(this)) throw new DOMException("Tainted", "SecurityError")
    callback(new Blob([`pixels of ${shown.get(this) ?? ""}`]))
  })
  URL.createObjectURL = () => "blob:https://manga.example/1"
  URL.revokeObjectURL = () => {}
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (url) => new Response(`file of ${url}`))
  vi.stubGlobal("fetch", fetchMock)
  sendMessageMock.mockReset()
})

const canvasSize = {
  width: Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "width")!,
  height: Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "height")!,
}
const imageAddress = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!

afterEach(() => {
  // Each test's recorder goes with it.
  Reflect.deleteProperty(window, Symbol.for("read-frog.manga-canvas-recorder"))
  for (const listener of listeners.splice(0)) document.removeEventListener(...listener)
  Object.defineProperties(HTMLCanvasElement.prototype, canvasSize)
  Object.defineProperty(HTMLImageElement.prototype, "src", imageAddress)
  Reflect.deleteProperty(HTMLCanvasElement.prototype, "setAttribute")
  Reflect.deleteProperty(document, "readyState")
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

const settle = () => vi.advanceTimersByTimeAsync(300)

/** The page's key each time the recorder tells of `canvas`; undefined while no page is there. */
function looksWhenTold(canvas: HTMLCanvasElement) {
  const looks: (string | null | undefined)[] = []
  canvas.addEventListener(MANGA_CANVAS_DRAWN_EVENT, () => looks.push(lookAtPage(canvas)?.key))
  return looks
}

async function captured(element: HTMLElement) {
  // The page reads files as data URLs, which takes a FileReader's timers.
  const capture = captureMangaPage(element)
  await vi.advanceTimersByTimeAsync(1000)
  return await capture
}

const base64 = (text: string) => btoa(text)

describe("a canvas its reader hasn't finished", () => {
  it("isn't a page until something is drawn on it", async () => {
    installRecorder()
    const canvas = canvasOf()
    expect(lookAtPage(canvas)).toBeNull()

    draw(canvas, picture("p1.jpg"), 0, 0)
    await settle()
    expect(lookAtPage(canvas)?.key).toBeTruthy()
  })

  it("waits while its files are drawn one after the other, and says when they are", async () => {
    installRecorder()
    const canvas = canvasOf()
    const drawn = vi.fn<() => void>()
    canvas.addEventListener(MANGA_CANVAS_DRAWN_EVENT, drawn)

    drawHalf(canvas, 0)
    await vi.advanceTimersByTimeAsync(200)
    drawHalf(canvas, 1)
    await vi.advanceTimersByTimeAsync(200)
    expect(lookAtPage(canvas)).toBeNull()
    expect(drawn).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(100)
    expect(lookAtPage(canvas)).not.toBeNull()
    expect(drawn).toHaveBeenCalledTimes(1)
  })

  // The other half's file came late: what was sent is only half the page.
  it("is another picture once the rest of it is drawn", async () => {
    installRecorder()
    const canvas = canvasOf()
    drawHalf(canvas, 0)
    await settle()
    const half = lookAtPage(canvas)!.key
    drawHalf(canvas, 1)
    await settle()
    expect(lookAtPage(canvas)!.key).not.toBe(half)
  })

  it("is finished, for a reader that draws every frame, once it stays the same", async () => {
    installRecorder()
    const canvas = canvasOf()
    const looks = looksWhenTold(canvas)
    const frame = setInterval(() => {
      contextOf(canvas).clearRect(0, 0, 800, 1200)
      drawPage(canvas, 1)
    }, 16)
    await vi.advanceTimersByTimeAsync(700)
    clearInterval(frame)
    // Never told to be gone, which would take its translation away.
    expect(looks[0]).toBeTruthy()
    expect(new Set(looks).size).toBe(1)
  })

  it("is another picture each time WebGL painted it", async () => {
    installRecorder()
    const canvas = canvasOf()
    const looks = looksWhenTold(canvas)
    for (let page = 1; page <= 2; page++) {
      new WebGL(canvas).drawArrays()
      await settle()
    }
    expect(looks).toEqual([expect.any(String), expect.any(String)])
    expect(looks[0]).not.toBe(looks[1])
  })

  // Frames of something else than files: neither quiet nor the same twice, as far as can be told.
  it("is taken as it is after a second, when it never rests and can't be told", async () => {
    installRecorder()
    const canvas = canvasOf()
    const looks = looksWhenTold(canvas)
    const frame = setInterval(() => {
      contextOf(canvas).putImageData({ width: 800, height: 1200 }, 0, 0)
    }, 16)
    await vi.advanceTimersByTimeAsync(900)
    expect(looks).toEqual([])
    await vi.advanceTimersByTimeAsync(400)
    clearInterval(frame)
    expect(looks).toEqual([expect.stringMatching(/^print:/)])
  })

  // A turn: the last page, and the next one through a circle that grows. Its files and draws are
  // the same in every frame, and its pixels a mix of two pages.
  it.each([
    ["is over", 2_000, 2_300],
    ["goes on for ever, for three seconds", 60_000, 3_000],
  ])("isn't there while it is turned to through a round clip, until that %s", async (...turn) => {
    installRecorder()
    const canvas = canvasOf()
    drawPage(canvas, 1)
    await settle()
    const looks = looksWhenTold(canvas)
    const [, turnMs, thereAfterMs] = turn
    const start = Date.now()
    const frame = setInterval(() => {
      const context = contextOf(canvas)
      drawPage(canvas, 1)
      context.save()
      context.beginPath()
      context.arc(400, 600, 1 + Date.now() - start, 0, 7)
      context.clip()
      drawPage(canvas, 2)
      context.restore()
      if (Date.now() - start >= turnMs) clearInterval(frame)
    }, 16)
    await vi.advanceTimersByTimeAsync(thereAfterMs - 100)
    // Only that the last page is gone.
    expect(looks).toEqual([undefined])
    expect(lookAtPage(canvas)).toBeNull()
    await vi.advanceTimersByTimeAsync(500)
    clearInterval(frame)
    expect(looks).toEqual([undefined, lookAtPage(canvas)!.key])
    expect(looks[1]).toMatch(/^canvas:/)
  })

  it.each([
    ["draws the next one over it", (canvas: HTMLCanvasElement) => drawHalf(canvas, 0, 2)],
    ["clears it", (canvas) => contextOf(canvas).clearRect(0, 0, 800, 1200)],
    ["paints over it with WebGL", (canvas) => new WebGL(canvas).drawArrays()],
    ["sets the canvas's size again", (canvas) => (canvas.width = 800)],
    ["sets it as an attribute", (canvas) => canvas.setAttribute("height", "1200")],
  ] as [string, (canvas: HTMLCanvasElement) => void][])(
    "is told to be gone as soon as its reader %s",
    async (_, turn) => {
      installRecorder()
      const canvas = canvasOf()
      draw(canvas, picture("p1.jpg"), 0, 0)
      await settle()
      const looks = looksWhenTold(canvas)

      turn(canvas)
      await vi.advanceTimersByTimeAsync(0)
      expect(looks).toEqual([undefined])

      drawPage(canvas, 2)
      await settle()
      expect(looks).toEqual([undefined, lookAtPage(canvas)!.key])
    },
  )
})

// A page's translation is kept under its key, and shown again wherever the key comes back.
describe("a canvas page's key", () => {
  it("is another one for every page, on a canvas of its own or on one for all", async () => {
    installRecorder()
    const first = canvasOf()
    const second = canvasOf()
    draw(first, picture("p1.jpg"), 0, 0)
    draw(second, picture("p2.jpg"), 0, 0)
    await settle()
    const keys = [lookAtPage(first)!.key, lookAtPage(second)!.key]

    draw(first, picture("p3.jpg"), 0, 0)
    await settle()
    keys.push(lookAtPage(first)!.key)
    expect(new Set(keys).size).toBe(3)
  })

  it("comes back with the page, drawn again on the same canvas or another", async () => {
    installRecorder()
    const canvas = canvasOf()
    drawPage(canvas, 1)
    await settle()
    const key = lookAtPage(canvas)!.key

    // To fade it in, or because the window came back.
    drawPage(canvas, 1)
    await settle()
    expect(lookAtPage(canvas)!.key).toBe(key)

    draw(canvas, picture("p2.jpg"), 0, 0)
    await settle()
    const other = canvasOf()
    drawPage(other, 1)
    await settle()
    expect(lookAtPage(other)!.key).toBe(key)
  })

  it("tells pages apart by their pixels where no recorder is", async () => {
    const canvas = canvasOf()
    expect(lookAtPage(canvas)).toBeNull()
    draw(canvas, picture("p1.jpg", { readable: true }), 0, 0)
    const first = lookAtPage(canvas)!.key
    draw(canvas, picture("p2.jpg", { readable: true }), 0, 0)
    expect(first).toBeTruthy()
    expect(lookAtPage(canvas)!.key).not.toBe(first)
  })
})

describe("what a canvas page is sent as", () => {
  it("its reader's files and draws, cut where they begin before the canvas or the file", async () => {
    installRecorder()
    const canvas = canvasOf(800, 1200)
    draw(canvas, picture("p1.jpg", { width: 1000, height: 1400 }), -50, -20)
    await settle()

    expect(await captured(canvas)).toEqual({
      kind: "source",
      method: "drawing",
      source: {
        kind: "canvas",
        width: 800,
        height: 1200,
        sources: [base64("file of https://img.manga.example/p1.jpg")],
        draws: [{ source: 0, sx: 50, sy: 20, sw: 800, sh: 1200, dx: 0, dy: 0, dw: 800, dh: 1200 }],
      },
    })
  })

  // A canvas as small as the window has lettering that can't be read; its files don't.
  it("as large as its files are, and no larger than a request may be", async () => {
    installRecorder()
    const [small, strip] = [canvasOf(400, 600), canvasOf(400, 8_000)]
    draw(small, picture("p1.jpg"), 0, 0, 400, 600)
    draw(strip, picture("strip.jpg", { width: 1600, height: 32_000 }), 0, 0, 400, 8_000)
    await settle()
    const whole = { source: 0, sx: 0, sy: 0, dx: 0, dy: 0 }
    expect(await captured(small)).toMatchObject({
      source: {
        width: 800,
        height: 1200,
        draws: [{ ...whole, sw: 800, sh: 1200, dw: 800, dh: 1200 }],
      },
    })
    expect(await captured(strip)).toMatchObject({
      source: {
        width: 819,
        height: 16_384,
        draws: [{ ...whole, sw: 1600, sh: 32_000, dh: 16_384 }],
      },
    })
    expect(MANGA_CANVAS_MAX_SIDE_PX).toBe(MANGA_MAX_SIDE_PX)
    expect(MANGA_CANVAS_MAX_PIXELS).toBe(MANGA_MAX_PIXELS)
  })

  // Its sides come out between two pixels, and rounded up they would be too many.
  it("never a pixel more than a request may be", async () => {
    installRecorder()
    const canvas = canvasOf(1000, 1500)
    draw(canvas, picture("p1.jpg", { width: 8_000, height: 12_000 }), 0, 0, 1000, 1500)
    await settle()
    const { source } = (await captured(canvas)) as { source: { width: number; height: number } }
    expect(source.width * source.height).toBeLessThanOrEqual(MANGA_MAX_PIXELS)
    expect(source.width * source.height).toBeGreaterThan(MANGA_MAX_PIXELS * 0.99)
  })

  it("only the page it shows, once that one's parts took the place of the one before", async () => {
    installRecorder()
    const canvas = canvasOf()
    drawPage(canvas, 1)
    await settle()
    drawPage(canvas, 2)
    // A reader marks a page as drawn so: nothing of it is on the canvas.
    draw(canvas, picture("mark.gif", { width: 1, height: 1 }), -1, -1)
    await settle()
    expect(await captured(canvas)).toMatchObject({ method: "drawing", source: halvesOf(2) })
  })

  // The last page over the next one, more and more see-through, and once not to be seen at all.
  it("only the page it shows, after its reader faded the one before out", async () => {
    installRecorder()
    const canvas = canvasOf()
    drawPage(canvas, 2)
    const context = contextOf(canvas)
    context.globalAlpha = 0
    context.drawImage(picture("p1.jpg"), 0, 0)
    await settle()
    expect(await captured(canvas)).toMatchObject({ method: "drawing", source: halvesOf(2) })
  })

  it("only what its reader put in the place of all there was", async () => {
    installRecorder()
    const canvas = canvasOf()
    drawPage(canvas, 1)
    const context = contextOf(canvas)
    context.globalCompositeOperation = "copy"
    context.drawImage(picture("p2.jpg", { width: 400 }), 0, 0)
    await settle()
    expect(await captured(canvas)).toMatchObject({ source: { sources: [fileOf("p2")] } })
  })

  // The whole file for each half, so that the clip is what puts them in their places.
  it("of each draw only the box its reader clipped it to", async () => {
    installRecorder()
    const canvas = canvasOf()
    const context = contextOf(canvas)
    for (const [top, offset] of [
      [0, -600],
      [600, 600],
    ] as const) {
      context.save()
      context.beginPath()
      context.rect(0, top, 800, 600)
      context.clip()
      context.drawImage(picture("p1.jpg"), 0, offset)
      context.restore()
    }
    await settle()
    const half = { source: 0, sx: 0, sw: 800, sh: 600, dx: 0, dw: 800, dh: 600 }
    expect(await captured(canvas)).toMatchObject({
      source: {
        sources: [fileOf("p1")],
        draws: [
          { ...half, sy: 600, dy: 0 },
          { ...half, sy: 0, dy: 600 },
        ],
      },
    })
  })

  it("of each draw only what all the clips around it share", async () => {
    installRecorder()
    const canvas = canvasOf()
    const context = contextOf(canvas)
    const clipTo = (...area: [number, number, number, number]) => {
      context.beginPath()
      context.rect(...area)
      context.clip()
    }
    clipTo(0, 0, 400, 1200)
    context.save()
    clipTo(0, 600, 800, 600)
    context.drawImage(picture("p1.jpg"), 0, 0)
    context.restore()
    context.save()
    context.drawImage(picture("p2.jpg"), 0, -600)
    await settle()
    const part = { sx: 0, sy: 600, sw: 400, sh: 600, dx: 0, dw: 400, dh: 600 }
    expect(await captured(canvas)).toMatchObject({
      source: {
        sources: [fileOf("p1"), fileOf("p2")],
        draws: [
          { ...part, source: 0, dy: 600 },
          { ...part, source: 1, dy: 0 },
        ],
      },
    })
  })

  it.each([
    ["as a property", (canvas: HTMLCanvasElement) => (canvas.width = 800)],
    ["as an attribute", (canvas: HTMLCanvasElement) => canvas.setAttribute("width", "800")],
  ])("the whole of what it draws once its clip went with the size set %s", async (_, resize) => {
    installRecorder()
    const canvas = canvasOf()
    const context = contextOf(canvas)
    context.beginPath()
    context.rect(0, 0, 100, 100)
    context.clip()
    // As good as new, though its reader saved nothing to come back to.
    resize(canvas)
    context.drawImage(picture("p1.jpg"), 0, 0)
    await settle()
    expect(await captured(canvas)).toMatchObject({
      source: { sources: [fileOf("p1")], draws: [{ dw: 800, dh: 1200 }] },
    })
  })

  // To keep it from being saved: one picture for all pages, or one with the site's name in it.
  it("with the page under a see-through picture, and without what is under the next page", async () => {
    installRecorder()
    const canvas = canvasOf()
    drawPage(canvas, 1)
    const context = contextOf(canvas)
    // Some readers draw all of it again in every frame.
    for (let frame = 0; frame < 3; frame++) {
      context.drawImage(picture("see-through.png", { readable: true }), 0, 0)
    }
    await settle()
    const sources = [fileOf("p1-0"), fileOf("p1-1"), base64(fileUrl("see-through.png"))]
    expect(await captured(canvas)).toMatchObject({ source: { sources } })

    draw(canvas, picture("p2.jpg", { readable: true }), 0, 0)
    await settle()
    expect(await captured(canvas)).toMatchObject({ source: { sources: [fileOf("p2")] } })
  })

  // Of the next page only a half has come: on the reader's work canvas the rest is white.
  it("without the last page where a work canvas brings paper", async () => {
    installRecorder()
    const [canvas, work] = [canvasOf(), document.createElement("canvas")]
    Object.assign(work, { width: 800, height: 1200 })
    drawPage(canvas, 1)
    contextOf(work).fillStyle = "#ffffff"
    contextOf(work).fillRect(0, 0, 800, 1200)
    drawHalf(work, 0, 2)
    draw(canvas, work, 0, 0)
    await settle()
    expect(await captured(canvas)).toMatchObject({ source: { sources: [fileOf("p2-0")] } })
  })

  it("without what its reader painted over, and with what it only dimmed", async () => {
    installRecorder()
    const [painted, dimmed] = [canvasOf(), canvasOf()]
    for (const canvas of [painted, dimmed]) {
      drawPage(canvas, 1)
      const context = contextOf(canvas)
      context.fillStyle = canvas === painted ? "#3b3b3b" : "rgba(0, 0, 0, 0.3)"
      context.fillRect(0, 0, 800, 1200)
      drawHalf(canvas, 0, 2)
    }
    await settle()
    expect(await captured(painted)).toMatchObject({ source: { sources: [fileOf("p2-0")] } })
    expect(await captured(dimmed)).toMatchObject({
      source: { sources: [fileOf("p1-1"), fileOf("p2-0")] },
    })
  })

  // The next page is smaller, on white: beside it, nothing of the one before may show.
  it("only what is left of a page its reader painted a part of over", async () => {
    installRecorder()
    const canvas = canvasOf()
    draw(canvas, picture("p1.jpg"), 0, 0)
    const context = contextOf(canvas)
    context.fillStyle = "#ffffff"
    context.fillRect(0, 0, 800, 900)
    context.drawImage(picture("p2.jpg"), 0, 0, 400, 600)
    await settle()
    expect(await captured(canvas)).toMatchObject({
      source: {
        sources: [fileOf("p1"), fileOf("p2")],
        draws: [{ source: 0, sy: 900, sh: 300 }, { source: 1 }],
      },
    })
  })

  // Nothing says what these show, so what lies under them must not be sent for them.
  it.each([
    [
      "a video's frame",
      (canvas: Canvas) => draw(canvas, document.createElement("video"), 0, 0, 800, 1200),
    ],
    [
      "pixels it worked out",
      (canvas: Canvas) => contextOf(canvas).putImageData({ width: 800, height: 1200 }, 0, 0),
    ],
    [
      "a page on its side",
      (canvas: Canvas) => {
        const context = contextOf(canvas)
        context.transform = { a: 0, b: 1, c: -1, d: 0, e: 800, f: 0 }
        context.drawImage(picture("wide.jpg", { width: 1200, height: 800, readable: true }), 0, 0)
      },
    ],
    [
      "a page under what is there",
      (canvas: Canvas) => {
        const context = contextOf(canvas)
        context.globalCompositeOperation = "destination-over"
        context.drawImage(picture("p2.jpg", { readable: true }), 0, 0)
      },
    ],
    [
      "a canvas painted with WebGL",
      (canvas: Canvas) => {
        const work = document.createElement("canvas")
        work.width = 800
        work.height = 1200
        new WebGL(work).drawArrays()
        draw(canvas, work, 0, 0)
      },
    ],
  ])("its pixels, when its reader draws %s", async (_, turn) => {
    installRecorder()
    const canvas = canvasOf()
    draw(canvas, picture("p1.jpg", { readable: true }), 0, 0)
    await settle()
    turn(canvas)
    await settle()
    expect(lookAtPage(canvas)?.key).toMatch(/^print:/)
    expect(await captured(canvas)).toMatchObject({ kind: "source", method: "pixels" })
  })

  // The server can't be told of these. Without them it still finds the page's lettering.
  it.each([
    [
      "a clip of another shape than a box",
      (context: InstanceType<typeof Context>) => {
        context.beginPath()
        context.arc(400, 600, 400, 0, 7)
        context.clip()
      },
    ],
    [
      "a clip of two boxes",
      (context: InstanceType<typeof Context>) => {
        context.beginPath()
        context.rect(0, 0, 800, 100)
        context.rect(0, 0, 800, 1200)
        context.clip()
      },
    ],
    ["a filter", (context: InstanceType<typeof Context>) => (context.filter = "invert(1)")],
  ])("its pixels if they can be read, or else its files, drawn through %s", async (_, change) => {
    installRecorder()
    const [readable, other] = [canvasOf(), canvasOf()]
    for (const canvas of [readable, other]) {
      const context = contextOf(canvas)
      change(context)
      context.drawImage(picture("p1.jpg", { readable: canvas === readable }), 0, 0)
    }
    await settle()
    expect(await captured(readable)).toMatchObject({ kind: "source", method: "pixels" })
    expect(await captured(other)).toMatchObject({
      method: "drawing",
      source: { sources: [fileOf("p1")] },
    })
  })

  // Other readers of the page have the same files, and the server its translation by them.
  it("its files, where they tell all, though its pixels can be read", async () => {
    installRecorder()
    const canvas = canvasOf()
    draw(canvas, picture("p1.jpg", { readable: true }), 0, 0)
    await settle()
    expect(await captured(canvas)).toMatchObject({
      method: "drawing",
      source: { sources: [fileOf("p1")] },
    })
  })

  // Read before the answer, on a slow connection: not a site that keeps its pictures.
  it("waits for a file that takes long", async () => {
    installRecorder()
    const canvas = canvasOf()
    draw(canvas, picture("p1.jpg"), 0, 0)
    await settle()
    fetchMock.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 8_000))
      return new Response("slow file")
    })
    const capture = captureMangaPage(canvas)
    await vi.advanceTimersByTimeAsync(9_000)
    expect(await capture).toMatchObject({
      kind: "source",
      source: { sources: [base64("slow file")] },
    })
  })

  it("the background's copy of a file the page may not read", async () => {
    installRecorder()
    const canvas = canvasOf()
    draw(canvas, picture("p1.jpg"), 0, 0)
    await settle()
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))
    sendMessageMock.mockResolvedValue({ base64: "QUJD" })

    expect(await captured(canvas)).toMatchObject({
      method: "drawing",
      source: { sources: ["QUJD"] },
    })
    expect(sendMessageMock).toHaveBeenCalledWith("fetchMangaImageBytes", {
      url: "https://img.manga.example/p1.jpg",
      page: window.location.origin,
      referrer: `${window.location.origin}/`,
    })
  })

  it.each([
    [{ reason: "refused", status: 403 }],
    [{ reason: "unreachable", status: 503 }],
  ] as const)("nothing, for the reason its file can't be had: %o", async (failure) => {
    installRecorder()
    const canvas = canvasOf()
    draw(canvas, picture("p1.jpg"), 0, 0)
    await settle()
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))
    sendMessageMock.mockResolvedValue(failure)
    expect(await captured(canvas)).toEqual({ kind: "unreadable", ...failure })
  })

  // The background puts together what a request can't carry; past some number, no page is.
  it("all its files when they are many, and its pixels when they are too many", async () => {
    installRecorder()
    const drawnFrom = (files: number, readable: boolean) => {
      const canvas = canvasOf()
      const height = 1200 / files
      for (let slice = 0; slice < files; slice++) {
        const file = picture(`s${slice}.jpg`, { height, readable })
        draw(canvas, file, 0, slice * height, 800, height)
      }
      return canvas
    }
    const [some, readable, kept] = [drawnFrom(24, false), drawnFrom(40, true), drawnFrom(40, false)]
    await settle()
    const capture = await captured(some)
    expect(capture).toMatchObject({ kind: "source", method: "drawing" })
    expect(capture).toHaveProperty("source.sources.length", 24)
    expect(await captured(readable)).toMatchObject({ kind: "source", method: "pixels" })
    expect(await captured(kept)).toEqual({ kind: "unreadable", reason: "unusable", status: null })
  })
})

describe("a page its reader puts together out of sight", () => {
  it.each([
    ["a canvas in no document", () => document.createElement("canvas"), (work: Canvas) => work],
    ["a canvas with no element", () => new OffscreenCanvas(1, 1), (work: Canvas) => work],
    [
      "a bitmap of such a canvas",
      () => new OffscreenCanvas(1, 1),
      async (work: Canvas) => await createImageBitmap(work),
    ],
    [
      "the bitmap such a canvas turns into",
      () => new OffscreenCanvas(1, 1),
      (work: Canvas) => (work as OffscreenCanvas).transferToImageBitmap(),
    ],
  ])("is told by its files, drawn from %s", async (_, create, finished) => {
    installRecorder()
    const work = create()
    const pages = [canvasOf(), canvasOf()]
    for (const [index, page] of pages.entries()) {
      // One canvas for all of them, cleared by setting its size.
      work.width = 800
      work.height = 1200
      drawPage(work, index + 1)
      draw(page, await finished(work), 0, 0)
    }
    await settle()
    expect(lookAtPage(pages[0]!)!.key).not.toBe(lookAtPage(pages[1]!)!.key)
    for (const [index, page] of pages.entries()) {
      expect(await captured(page)).toMatchObject({ method: "drawing", source: halvesOf(index + 1) })
    }
  })

  it("is told by the bitmap handed to its canvas, which takes the picture with it", async () => {
    installRecorder()
    const work = new OffscreenCanvas(800, 1200)
    const pages = [canvasOf(), canvasOf()]
    for (const [index, page] of pages.entries()) {
      // The second page is only as long as this.
      if (index === 0) drawPage(work, 1)
      else drawHalf(work, 0, 2)
      contextOf(page).transferFromImageBitmap(work.transferToImageBitmap())
    }
    await settle()
    expect(await captured(pages[0]!)).toMatchObject({ method: "drawing", source: halvesOf(1) })
    expect(await captured(pages[1]!)).toMatchObject({ source: { sources: [fileOf("p2-0")] } })
  })

  // The reader goes on with the next page while the browser still makes the bitmap.
  it("is what its bitmap was made of, whatever is drawn there since", async () => {
    installRecorder()
    const work = new OffscreenCanvas(800, 1200)
    const page = canvasOf()
    drawHalf(work, 0, 1)
    const bitmap = createImageBitmap(work)
    drawHalf(work, 1, 2)
    draw(page, await bitmap, 0, 0)
    await settle()
    expect(await captured(page)).toMatchObject({ source: { sources: [fileOf("p1-0")] } })
  })

  // Scrambled there, or with a margin that isn't part of the page.
  it("is told as it lands: cut, moved and scaled", async () => {
    installRecorder()
    const work = document.createElement("canvas")
    work.width = 1000
    work.height = 1200
    draw(work, picture("p1.jpg"), 100, 0)
    const page = canvasOf(400, 600)
    draw(page, work, 100, 0, 800, 1200, 0, 0, 400, 600)
    await settle()
    expect(await captured(page)).toMatchObject({
      source: {
        width: 800,
        height: 1200,
        draws: [{ source: 0, sx: 0, sy: 0, sw: 800, sh: 1200, dx: 0, dy: 0, dw: 800, dh: 1200 }],
      },
    })
  })
})

// The account was let in with the site open: the recorder comes to canvases already drawn.
describe("a recorder that came late", () => {
  it("missed what was drawn, not what is drawn from then on", async () => {
    const canvas = canvasOf()
    draw(canvas, picture("p1.jpg"), 0, 0)
    installRecorder({ late: true })
    expect(lookAtPage(canvas)).not.toBeNull()
    expect(await captured(canvas)).toEqual({ kind: "missed" })

    // Part of a page over what it didn't see.
    drawHalf(canvas, 1)
    await settle()
    expect(await captured(canvas)).toEqual({ kind: "missed" })

    draw(canvas, picture("p2.jpg"), 0, 0)
    await settle()
    expect(await captured(canvas)).toMatchObject({ kind: "source", method: "drawing" })

    // Made for this page, so it wasn't there before.
    const work = new OffscreenCanvas(800, 1200)
    drawPage(work, 3)
    contextOf(canvas).clearRect(0, 0, 800, 1200)
    draw(canvas, work, 0, 0)
    await settle()
    expect(await captured(canvas)).toMatchObject({ method: "drawing", source: halvesOf(3) })
  })
})

// Kakao Page: a strip is fetched and drawn 200 px from the window, and emptied three windows away.
describe("a canvas its reader draws once the window is near it", () => {
  const NEAR = { rootMargin: "200px 0px" }

  /** The browser's, which never tells: no window comes near in here. */
  class Observer {
    readonly rootMargin: string
    readonly scrollMargin: string | undefined
    constructor(
      _callback: IntersectionObserverCallback,
      { rootMargin = "0px", scrollMargin }: IntersectionObserverInit = {},
    ) {
      const sides = rootMargin.split(" ").length
      this.rootMargin = sides === 2 ? `${rootMargin} ${rootMargin}` : rootMargin
      this.scrollMargin = scrollMargin
    }
    observe(_target: Element) {}
    unobserve(_target: Element) {}
    disconnect() {}
  }

  beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", class extends Observer {})
    installRecorder()
  })

  /** A strip in a box of its own, and what its reader was told of it. */
  function strip(margins: IntersectionObserverInit) {
    const box = document.createElement("div")
    const canvas = canvasOf()
    box.append(canvas)
    document.body.append(box)
    const told: boolean[] = []
    const observer = new IntersectionObserver(
      (entries) => told.push(...entries.map((entry) => entry.isIntersecting)),
      margins,
    )
    observer.observe(box)
    return { box, canvas, observer, told }
  }

  it.each([NEAR, { scrollMargin: "200px" }])(
    "is drawn when it is wanted, and no other one is: %o",
    (margins) => {
      const [wanted, other] = [strip(margins), strip(margins)]
      hurryPictures(wanted.canvas)
      expect(wanted.told).toEqual([true])
      expect(other.told).toEqual([])
    },
  )

  it("is asked for by itself, and not by a box that holds others too", () => {
    const { box, canvas, observer, told } = strip(NEAR)
    box.append(canvasOf())
    hurryPictures(canvas)
    expect(told).toEqual([])
    observer.observe(canvas)
    hurryPictures(canvas)
    expect(told).toEqual([true])
  })

  it("is asked for once until it is drawn, and again after its reader emptied it", () => {
    const { canvas, told } = strip(NEAR)
    hurryPictures(canvas)
    hurryPictures(canvas)
    expect(told).toHaveLength(1)

    // White, until its page is there.
    contextOf(canvas).fillStyle = "#ffffff"
    contextOf(canvas).fillRect(0, 0, 800, 1200)
    hurryPictures(canvas)
    expect(told).toHaveLength(1)

    draw(canvas, picture("p1.jpg"), 0, 0)
    hurryPictures(canvas)
    expect(told).toHaveLength(1)

    canvas.width = 0
    hurryPictures(canvas)
    expect(told).toHaveLength(2)
  })

  it.each(["0px", "-10% 0px"])(
    "doesn't count as seen where a site looks for that: %s",
    (rootMargin) => {
      const { canvas, told } = strip({ rootMargin })
      hurryPictures(canvas)
      expect(told).toEqual([])
    },
  )

  it("is asked for again if its reader only comes to watch it later", () => {
    const { box, canvas, observer, told } = strip(NEAR)
    observer.unobserve(box)
    hurryPictures(canvas)
    observer.observe(box)
    hurryPictures(canvas)
    expect(told).toEqual([true])
  })

  it("is left alone once its reader watches it no more", () => {
    const [one, other] = [strip(NEAR), strip(NEAR)]
    one.observer.unobserve(one.box)
    other.observer.disconnect()
    for (const { canvas } of [one, other]) hurryPictures(canvas)
    expect([...one.told, ...other.told]).toEqual([])
  })

  // Lezhin puts an `<img>` in the box of a strip, and watches the last box once more: for how much
  // of the episode was read.
  describe("or a box that it puts a picture in", () => {
    /** A page, the empty boxes after it, and what their reader was told of: one observer a margin. */
    function column(count: number, ...margins: string[]) {
      const boxes = Array.from({ length: count + 1 }, () => {
        const box = document.createElement("div")
        box.getBoundingClientRect = () => new DOMRect(0, 0, 720, 1080)
        document.body.append(box)
        return box
      })
      const page = document.createElement("img")
      page.getBoundingClientRect = () => new DOMRect(0, 0, 720, 1080)
      boxes[0]!.append(page)
      const told = margins.map(() => [] as Element[])
      const observers = margins.map(
        (rootMargin, index) =>
          new IntersectionObserver(
            (entries) => told[index]!.push(...entries.map((entry) => entry.target)),
            { rootMargin },
          ),
      )
      const observe = () => {
        for (const observer of observers) for (const box of boxes) observer.observe(box)
      }
      return { page, next: boxes.slice(1), told, observe }
    }

    it("is told of once", () => {
      const { page, next, told, observe } = column(6, "100%")
      observe()
      hurryPlacesAfter(page, 4)
      hurryPlacesAfter(page, 4)
      expect(told).toEqual([next.slice(0, 4)])
    })

    it("isn't told of by what sees how far the reader is", () => {
      const margins = ["0px", "99999999px 0px -100% 0px"]
      const { page, told, observe } = column(2, ...margins)
      observe()
      hurryPlacesAfter(page, 4)
      expect(told).toEqual([[], []])
    })

    it("is told of as soon as its reader watches it", () => {
      const { page, next, told, observe } = column(1, "100%")
      hurryPlacesAfter(page, 4)
      expect(told).toEqual([[]])
      observe()
      hurryPlacesAfter(page, 4)
      expect(told).toEqual([next])
    })
  })
})

// Bilibili Comics draws the next two pages out of the document, and puts them in as they are turned
// to; mangaz does so with an `<img>` of each page it put together.
describe("a page its reader has ready out of the document", () => {
  /** As the reader of a chapter makes them: each gets its size as it is made. */
  function canvasesOf(count: number) {
    return Array.from({ length: count }, () => {
      const canvas = canvasOf()
      canvas.remove()
      return canvas
    })
  }

  function drawFile(canvas: HTMLCanvasElement, page: number) {
    draw(canvas, picture(`p${page}.jpg`), 0, 0)
  }

  /** An `<img>` with a file of the page's own making, and its number. */
  function imageOf(page: number, address = `blob:https://manga.example/${page}`) {
    const image = document.createElement("img")
    image.setAttribute("no", String(page))
    image.setAttribute("width", String(800 + page))
    image.src = address
    image.dispatchEvent(new Event("load"))
    return image
  }

  function show(...pages: HTMLElement[]) {
    document.body.replaceChildren(...pages)
  }

  beforeEach(() => installRecorder())

  // The left page of two may be drawn before the right one, and after a jump the pages before.
  it("is the next one by when its canvas was made, not by when it was drawn", async () => {
    const [before, shownNow, next, after, last] = canvasesOf(5)
    show(shownNow!)
    for (const page of [shownNow, before, after, last, next]) drawFile(page!, 1)
    await settle()
    expect(readyPagesAfter(shownNow!, 4)).toEqual([next, after, last])
    expect(readyPagesAfter(shownNow!, 2)).toEqual([next, after])
  })

  it("is none that isn't drawn yet, and is told of as it is", async () => {
    const told = vi.fn<() => void>()
    document.addEventListener(MANGA_PAGE_READIED_EVENT, told)
    const [shownNow, next] = canvasesOf(2)
    show(shownNow!)
    drawFile(shownNow!, 1)
    await settle()
    expect(readyPagesAfter(shownNow!, 4)).toEqual([])
    expect(told).not.toHaveBeenCalled()

    drawFile(next!, 2)
    await settle()
    expect(told).toHaveBeenCalledTimes(1)
    expect(readyPagesAfter(shownNow!, 4)).toEqual([next])
    document.removeEventListener(MANGA_PAGE_READIED_EVENT, told)
  })

  it("has its name at once as it is shown, if it is all drawn", async () => {
    const [drawn, half] = canvasesOf(2)
    drawFile(drawn!, 1)
    await settle()
    drawFile(half!, 2)
    show(drawn!, half!)
    expect(shownKey(drawn!)).toBe(lookAtPage(drawn!)!.key)
    expect(shownKey(half!)).toBeNull()
  })

  it("is none that was shown, though its reader takes it out again", async () => {
    const [first, second, third] = canvasesOf(3)
    show(first!)
    for (const page of [first, second, third]) drawFile(page!, 1)
    await settle()
    show(second!)
    expect(readyPagesAfter(second!, 4)).toEqual([third])
    show(first!)
    expect(readyPagesAfter(first!, 4)).toEqual([third])
    // Nor once it is drawn anew.
    drawFile(second!, 7)
    await settle()
    expect(readyPagesAfter(first!, 4)).toEqual([third])
  })

  // The page it shows is then another picture, and would be translated once more.
  it("is no canvas that a reader only puts a page together on", async () => {
    const [shownNow, work, nextWork] = canvasesOf(3)
    show(shownNow!)
    drawFile(work!, 1)
    draw(shownNow!, work!, 0, 0)
    drawFile(nextWork!, 2)
    await settle()
    expect(readyPagesAfter(shownNow!, 4)).toEqual([])
  })

  it("is sent as it will be once it is shown, and goes by the same key then", async () => {
    const [shownNow, next] = canvasesOf(2)
    show(shownNow!)
    drawFile(shownNow!, 1)
    drawPage(next!, 2)
    await settle()
    const ahead = { look: lookAtPage(next!), capture: await captured(next!) }
    expect(ahead.look?.key).toMatch(/^canvas:/)
    expect(ahead.capture).toMatchObject({ method: "drawing", source: halvesOf(2) })
    show(next!)
    fetchMock.mockClear()
    expect({ look: lookAtPage(next!), capture: await captured(next!) }).toEqual(ahead)
    // It is asked of the recorder once, in the document or out of it.
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("is the next `<img>` by the number that its reader gave it", () => {
    const [shownNow, far, after, next, before] = [5, 9, 7, 6, 4].map((page) => imageOf(page))
    show(shownNow!)
    expect(readyPagesAfter(shownNow!, 2)).toEqual([next, after])
    // The ones between are still to come.
    expect(readyPagesAfter(shownNow!, 3)).toEqual([next, after])
    expect(readyPagesAfter(shownNow!, 4)).toEqual([next, after, far])
    expect(readyPagesAfter(before!, 1)).toEqual([])
  })

  it("is no `<img>` that only its size tells from the others", () => {
    const [shownNow, next] = [imageOf(1), imageOf(2)]
    show(shownNow)
    next.removeAttribute("no")
    expect(readyPagesAfter(shownNow, 4)).toEqual([])
  })

  // What a reader loads from the site are the files it makes a page of.
  it("is no `<img>` of a file that the site serves", () => {
    const shownNow = imageOf(1)
    show(shownNow)
    imageOf(2, "https://img.manga.example/2.jpg")
    expect(readyPagesAfter(shownNow, 4)).toEqual([])
  })

  it("leaves the `<img>` to work as it does without the recorder", () => {
    const image = document.createElement("img")
    image.src = "/p/1.jpg"
    expect(image.getAttribute("src")).toBe("/p/1.jpg")
    expect(image.src).toBe(`${window.location.origin}/p/1.jpg`)
  })
})

it("is known of no page where there is no recorder", () => {
  expect(readyPagesAfter(canvasOf(), 4)).toEqual([])
})

// Going back, the browser may bring a chapter as it was before the account was let in.
describe("a page without a recorder", () => {
  it("gets one as it is first captured, and its canvases count as missed", async () => {
    const canvas = canvasOf()
    draw(canvas, picture("p1.jpg"), 0, 0)
    sendMessageMock.mockImplementation(async (type) => {
      if (type === "recordMangaCanvases") installRecorder({ late: true })
    })
    expect(await captured(canvas)).toEqual({ kind: "missed" })
    expect(await captured(canvas)).toEqual({ kind: "missed" })
    expect(sendMessageMock).toHaveBeenCalledTimes(1)
  })

  // One a user's own rule names, say.
  it("is known by its pixels where the site is none that has it", async () => {
    const [readable, taken] = [canvasOf(), canvasOf()]
    draw(readable, picture("p1.jpg", { readable: true }), 0, 0)
    draw(taken, picture("p2.jpg"), 0, 0)
    expect(await captured(readable)).toMatchObject({ kind: "source", method: "pixels" })
    expect(await captured(taken)).toMatchObject({ kind: "unreadable", reason: "unusable" })
  })
})

describe("an <img> page", () => {
  it("is fetched by the background from the reader's disk only for a page that is there too", async () => {
    const image = picture("p1.jpg")
    image.src = "file:///Users/ada/p1.jpg"
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))
    expect(await captureMangaPage(image)).toMatchObject({ kind: "unreadable" })

    vi.stubGlobal("location", new URL("file:///Users/ada/page.html"))
    expect(await captureMangaPage(image)).toMatchObject({
      method: "address",
      // The origin is "null" here, as in Firefox.
      source: { url: "file:///Users/ada/p1.jpg", page: "file://", referrer: "" },
    })
  })

  it("goes with the page's whole address too, where the browser tells that itself", async () => {
    window.history.replaceState(null, "", "/c/21?book=7")
    document.head.innerHTML = '<meta name="referrer" content="unsafe-url">'
    onTestFinished(() => {
      window.history.replaceState(null, "", "/")
      document.head.replaceChildren()
    })
    const { origin } = window.location
    expect(await captured(picture("p1.jpg"))).toMatchObject({
      source: { referrer: `${origin}/`, wholeReferrer: `${origin}/c/21?book=7` },
    })
  })

  it("isn't there while it loads, nor while the site shows an SVG in its place", () => {
    const image = picture("p1.jpg")
    expect(lookAtPage(image)?.key).toBe("img:https://img.manga.example/p1.jpg")
    Object.defineProperty(image, "complete", { value: false })
    expect(lookAtPage(image)).toBeNull()
    for (const placeholder of ["loading.svg", "loading.svg?v=2"]) {
      expect(lookAtPage(picture(placeholder))).toBeNull()
    }
    const inline = picture("p2.jpg")
    inline.src = "data:image/svg+xml;base64,PHN2Zy8+"
    expect(lookAtPage(inline)).toBeNull()
  })

  it("goes with the size the page shows, by which another picture in its place is told", async () => {
    expect(await captured(picture("p1.jpg", { width: 720, height: 1080 }))).toMatchObject({
      method: "address",
      source: { kind: "url", shown: { width: 720, height: 1080 } },
    })
  })

  // `Access-Control-Allow-Origin: *`, as WEBTOON's picture server answers.
  it("is read without cookies from a server that lets every origin read, but not with them", async () => {
    fetchMock.mockImplementation(async (_, init) => {
      if (init?.credentials === "include") throw new TypeError("Failed to fetch")
      return new Response("the file")
    })
    const image = picture("p1.jpg")
    const capture = captureMangaPage(image, "address")
    await vi.advanceTimersByTimeAsync(1000)

    expect(await capture).toEqual({
      kind: "source",
      method: "file",
      source: {
        kind: "bytes",
        base64: base64("the file"),
        shown: { width: 800, height: 1200 },
      },
    })
    expect(fetchMock.mock.calls.map(([, init]) => init)).toEqual([
      expect.objectContaining({ credentials: "include", headers: { Accept: MANGA_IMAGE_ACCEPT } }),
      expect.objectContaining({ credentials: "omit", headers: { Accept: MANGA_IMAGE_ACCEPT } }),
    ])
  })

  // As long as the page may, so may the site's own scripts.
  it.each([
    ["once its server refused the background", true, true, true],
    ["not when the background couldn't reach its server", false, true, false],
    ["not while the page shows nothing of it", true, false, false],
  ])("is asked to be let read %s", async (_, refused, loaded, asked) => {
    whileLetReadMock.mockResolvedValue(new Response("the file"))
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))
    const image = picture("p1.jpg")
    Object.defineProperty(image, "complete", { value: loaded })
    const capture = captureMangaPage(image, "address", refused)
    await vi.advanceTimersByTimeAsync(1000)
    expect((await capture).kind).toBe(asked ? "source" : "unreadable")
    expect(whileLetReadMock).toHaveBeenCalledTimes(asked ? 1 : 0)
  })
})

describe("an <img> page's key", () => {
  /** The size of its file the browser has taken for now. */
  function show(image: HTMLImageElement, size: number) {
    Object.defineProperty(image, "currentSrc", {
      value: `https://img.manga.example/p1.jpg?w=${size}`,
      configurable: true,
    })
  }

  it("stays the same whichever size of its file the window's width calls for", () => {
    const image = picture("p1.jpg?w=1080")
    image.srcset = "p1.jpg?w=640 640w, p1.jpg?w=1080 1080w"
    show(image, 640)
    const key = lookAtPage(image)!.key
    show(image, 1080)
    expect(lookAtPage(image)!.key).toBe(key)

    // The reader put the next page there.
    image.srcset = "p2.jpg?w=640 640w, p2.jpg?w=1080 1080w"
    expect(lookAtPage(image)!.key).not.toBe(key)
  })

  it("goes by the sources of its <picture> too", () => {
    const image = picture("p1.jpg")
    const source = document.createElement("source")
    source.srcset = "p1.webp"
    const holder = document.createElement("picture")
    holder.append(source, image)
    show(image, 640)
    const key = lookAtPage(image)!.key
    show(image, 1080)
    expect(lookAtPage(image)!.key).toBe(key)
    source.srcset = "p2.webp"
    expect(lookAtPage(image)!.key).not.toBe(key)
  })

  it("is its address without either: a lazy reader changes only that", () => {
    const image = picture("p1.jpg")
    expect(lookAtPage(image)!.key).toBe("img:https://img.manga.example/p1.jpg")
  })
})

describe("a page its reader shows in strips", () => {
  /** As SpeedBinb lays them out: 842 pixels in 421, each strip over the end of the last. */
  function stripPage() {
    const box = document.createElement("div")
    const strips = [408, 400, 402].map((height, index) =>
      picture(`p1-${index}.jpg`, { width: 842, height, readable: true }),
    )
    box.append(...strips)
    document.body.append(box)
    const place = (element: HTMLElement, top: number, width: number, height: number) =>
      Object.defineProperties(element, {
        offsetTop: { value: top },
        offsetLeft: { value: 10 },
        offsetWidth: { value: width },
        offsetHeight: { value: height },
      })
    place(box, 50, 420, 600)
    strips.forEach((strip, index) => place(strip, 50 + [0, 202, 400][index]!, 421, 200))
    return { box, strips }
  }

  it("is there once all of them are, under a name of its own", () => {
    const { box, strips } = stripPage()
    const key = lookAtPage(box)!.key
    Object.defineProperty(strips[2]!, "complete", { value: false })
    expect(lookAtPage(box)).toBeNull()

    Object.defineProperty(strips[2]!, "complete", { value: true })
    strips[2]!.src = "https://img.manga.example/p2-2.jpg"
    expect(lookAtPage(box)!.key).not.toBe(key)
    box.replaceChildren()
    expect(lookAtPage(box)).toBeNull()
  })

  it("is sent as one picture, as large as the site's files are", async () => {
    const { box, strips } = stripPage()
    const drawImage = vi.spyOn(Context.prototype, "drawImage")
    const capture = await captured(box)

    expect(capture).toMatchObject({ kind: "source", method: "pixels" })
    const { canvas } = drawImage.mock.contexts[0] as { canvas: HTMLCanvasElement }
    expect([canvas.width, canvas.height]).toEqual([840, 1200])
    expect(drawImage.mock.calls).toEqual([
      [strips[0], 0, 0],
      [strips[1], 0, 404],
      [strips[2], 0, 800],
    ])
  })
})
