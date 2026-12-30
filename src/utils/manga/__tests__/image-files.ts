// The first bytes of image files, as much as `readMangaImageInfo` reads, for tests.

function bytes(...parts: (number[] | string | Uint8Array)[]): Uint8Array<ArrayBuffer> {
  const arrays = parts.map((part) =>
    typeof part === "string"
      ? Uint8Array.from(part, (char) => char.charCodeAt(0))
      : part instanceof Uint8Array
        ? part
        : Uint8Array.from(part),
  )
  const out = new Uint8Array(arrays.reduce((sum, array) => sum + array.length, 0))
  let at = 0
  for (const array of arrays) {
    out.set(array, at)
    at += array.length
  }
  return out
}

const u16be = (value: number) => [(value >> 8) & 0xff, value & 0xff]
const u16le = (value: number) => [value & 0xff, (value >> 8) & 0xff]
const u24le = (value: number) => [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff]
const u32be = (value: number) => [
  (value >>> 24) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 8) & 0xff,
  value & 0xff,
]
const u32le = (value: number) => u32be(value).reverse()

interface ExifOptions {
  /** The byte order: big-endian, or little-endian as many phones write. */
  little?: boolean
  /** The TIFF type of the orientation: 3 is a SHORT, 4 a LONG. */
  kind?: 3 | 4
}

/** An EXIF block, a TIFF file, with an orientation: 6 turns a picture a quarter. */
function exifBlock(orientation: number, { little = false, kind = 3 }: ExifOptions) {
  const u16 = little ? u16le : u16be
  const u32 = little ? u32le : u32be
  return bytes(
    little ? "II*\0" : "MM\0*",
    // Its first directory right after the header, with one entry.
    [...u32(8), ...u16(1)],
    [...u16(0x0112), ...u16(kind), ...u32(1)],
    kind === 4 ? u32(orientation) : [...u16(orientation), 0, 0],
    u32(0),
  )
}

/** A block of a JPEG that EXIF and XMP share, told apart by how it begins. */
function app1(...content: (string | Uint8Array)[]) {
  const body = bytes(...content)
  return bytes([0xff, 0xe1, ...u16be(2 + body.length)], body)
}

export const jpegExif = (orientation: number, options: ExifOptions = {}) =>
  app1("Exif\0\0", exifBlock(orientation, options))

export const jpegXmp = () => app1("http://ns.adobe.com/xap/1.0/\0", "<x:xmpmeta/>")

/** A JPEG, its `blocks` before anything else, where cameras and editors write them. */
export function jpegFile(width: number, height: number, ...blocks: Uint8Array[]) {
  return bytes(
    [0xff, 0xd8],
    ...blocks,
    // A quantisation table first, as cameras write.
    [0xff, 0xdb, ...u16be(4), 0, 0],
    [0xff, 0xc0, ...u16be(17), 8, ...u16be(height), ...u16be(width), 3],
    new Uint8Array(12),
  )
}

function pngChunk(type: string, data: number[] | Uint8Array) {
  return bytes(u32be(data.length), type, data, [0, 0, 0, 0])
}

export const pngAnimation = () => pngChunk("acTL", [...u32be(2), ...u32be(0)])

export const pngExif = (orientation: number) => pngChunk("eXIf", exifBlock(orientation, {}))

/** A PNG, its `chunks` before the image data. */
export function pngFile(width: number, height: number, ...chunks: Uint8Array[]) {
  return bytes(
    "\x89PNG\r\n\x1A\n",
    pngChunk("IHDR", [...u32be(width), ...u32be(height), 8, 6, 0, 0, 0]),
    ...chunks,
    pngChunk("IDAT", [0]),
  )
}

export function gifFile(width: number, height: number, frames: number) {
  const frame = [
    0x2c,
    ...u16le(0),
    ...u16le(0),
    ...u16le(width),
    ...u16le(height),
    0,
    // The LZW code size, one sub-block of data, the end of the sub-blocks.
    2,
    2,
    0x4c,
    0x01,
    0,
  ]
  return bytes(
    "GIF89a",
    [...u16le(width), ...u16le(height), 0, 0, 0],
    // A graphic control extension before each frame, as animations have.
    Array.from({ length: frames }, () => [0x21, 0xf9, 4, 0, 10, 0, 0, 0, ...frame]).flat(),
    [0x3b],
  )
}

export function webpFile(
  kind: "VP8X" | "VP8 " | "VP8L",
  width: number,
  height: number,
  animated = false,
) {
  let chunk: number[]
  if (kind === "VP8X") {
    chunk = [animated ? 0x02 : 0, 0, 0, 0, ...u24le(width - 1), ...u24le(height - 1)]
  } else if (kind === "VP8 ") {
    chunk = [0, 0, 0, 0x9d, 0x01, 0x2a, ...u16le(width), ...u16le(height)]
  } else {
    const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14)
    // The signature, the size, then image data.
    chunk = [0x2f, bits & 0xff, (bits >>> 8) & 0xff, (bits >>> 16) & 0xff, (bits >>> 24) & 0xff]
    chunk.push(...Array.from({ length: 16 }, () => 0))
  }
  return bytes("RIFF", u32be(0), "WEBP", kind, [chunk.length, 0, 0, 0], chunk)
}

function box(type: string, ...content: (number[] | Uint8Array)[]) {
  const body = bytes(...content)
  return bytes(u32be(8 + body.length), type, body)
}

export function avifFile(width: number, height: number, animated = false) {
  const ispe = box("ispe", [0, 0, 0, 0], u32be(width), u32be(height))
  const meta = box("meta", [0, 0, 0, 0], box("hdlr", [0, 0, 0, 0]), box("iprp", box("ipco", ispe)))
  return bytes(
    box(
      "ftyp",
      Array.from(animated ? "avis" : "avif", (c) => c.charCodeAt(0)),
      u32be(0),
    ),
    meta,
  )
}
