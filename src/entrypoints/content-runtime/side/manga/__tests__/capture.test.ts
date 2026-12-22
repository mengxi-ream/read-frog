// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MANGA_CANVAS_DRAWN_EVENT } from "@/utils/manga/canvas-protocol"
import { installMangaCanvasRecorder } from "@/utils/manga/canvas-recorder"
import { MANGA_IMAGE_ACCEPT } from "@/utils/manga/protocol"
import { captureMangaPage, lookAtPage } from "../capture"

const { sendMessageMock } = vi.hoisted(() => ({
  sendMessageMock: vi.fn<(type: string, data?: unknown) => Promise<unknown>>(),
}))

vi.mock("@/utils/message", () => ({ sendMessage: sendMessageMock }))

// ------------------------------------------------------------------ canvases, which jsdom hasn't

/** What each canvas shows, as the pictures drawn on it; nothing on a blank one. */
let shown = new WeakMap<object, string>()
/** The canvases with another origin's pictures on them, which can't be read back. */
let tainted = new WeakSet<object>()

/** The class anew for every test: the recorder wraps its methods. */
function createContextClass() {
  return class {
    globalCompositeOperation = "source-over"
    constructor(readonly canvas: HTMLCanvasElement) {}
    getTransform() {
      return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
    }
    clearRect(..._area: number[]) {
      shown.delete(this.canvas)
    }
    drawImage(image: HTMLImageElement | HTMLCanvasElement, ..._place: number[]) {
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
      if (shown.has(image)) shown.set(this.canvas, shown.get(image)!)
      if (tainted.has(image)) tainted.add(this.canvas)
    }
  }
}

let Context = createContextClass()

function canvasOf(width = 800, height = 1200) {
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  document.body.append(canvas)
  return canvas
}

/** A picture of the site's, `readable` where its server lets the page read it. */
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

/** As the site's reader calls it, past the recorder. */
function draw(canvas: HTMLCanvasElement, image: HTMLImageElement, ...place: number[]) {
  new Context(canvas).drawImage(image, ...place)
}

/** The top and bottom halves of a page, from one file each. */
function drawHalf(canvas: HTMLCanvasElement, half: 0 | 1, page = 1) {
  const file = picture(`p${page}-${half}.jpg`, { height: 600 })
  draw(canvas, file, 0, 0, 800, 600, 0, half * 600, 800, 600)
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

afterEach(() => {
  // Each test's recorder goes with it.
  Reflect.deleteProperty(window, Symbol.for("read-frog.manga-canvas-recorder"))
  for (const listener of listeners.splice(0)) document.removeEventListener(...listener)
  Object.defineProperties(HTMLCanvasElement.prototype, canvasSize)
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

async function captured(element: HTMLCanvasElement | HTMLImageElement) {
  // The recorder and the page read files as data URLs, which takes a FileReader's timers.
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
      new Context(canvas).clearRect(0, 0, 800, 1200)
      drawHalf(canvas, 0)
      drawHalf(canvas, 1)
    }, 16)
    await vi.advanceTimersByTimeAsync(700)
    clearInterval(frame)
    // Never told to be gone, which would take its translation away.
    expect(looks[0]).toBeTruthy()
    expect(new Set(looks).size).toBe(1)
  })

  it.each([
    ["draws the next one over it", (canvas: HTMLCanvasElement) => drawHalf(canvas, 0, 2)],
    ["clears it", (canvas) => new Context(canvas).clearRect(0, 0, 800, 1200)],
    ["sets the canvas's size again", (canvas) => (canvas.width = 800)],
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

      drawHalf(canvas, 0, 2)
      drawHalf(canvas, 1, 2)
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
    drawHalf(canvas, 0)
    drawHalf(canvas, 1)
    await settle()
    const key = lookAtPage(canvas)!.key

    // To fade it in, or because the window came back.
    drawHalf(canvas, 0)
    drawHalf(canvas, 1)
    await settle()
    expect(lookAtPage(canvas)!.key).toBe(key)

    draw(canvas, picture("p2.jpg"), 0, 0)
    await settle()
    const other = canvasOf()
    drawHalf(other, 0)
    drawHalf(other, 1)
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
        draws: [{ source: 0, sx: 50, sy: 20, sw: 950, sh: 1380, dx: 0, dy: 0, dw: 950, dh: 1380 }],
      },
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
      referrer: window.location.href,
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

  it("its pixels, when it is drawn from more files than a request carries", async () => {
    installRecorder()
    const [readable, kept] = [canvasOf(), canvasOf()]
    for (let slice = 0; slice < 5; slice++) {
      const place = [0, slice * 240, 800, 240] as const
      draw(readable, picture(`s${slice}.jpg`, { height: 240, readable: true }), ...place)
      draw(kept, picture(`s${slice}.jpg`, { height: 240 }), ...place)
    }
    await settle()
    expect(await captured(readable)).toMatchObject({ kind: "source", method: "pixels" })
    expect(await captured(kept)).toEqual({ kind: "unreadable", reason: "unusable", status: null })
  })
})

// The Beta was turned on with the site open: the recorder comes to canvases already drawn.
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
  })
})

describe("an <img> page", () => {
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
      source: { kind: "bytes", base64: base64("the file") },
    })
    expect(fetchMock.mock.calls.map(([, init]) => init)).toEqual([
      { credentials: "include", headers: { Accept: MANGA_IMAGE_ACCEPT } },
      { credentials: "omit", headers: { Accept: MANGA_IMAGE_ACCEPT } },
    ])
  })
})
