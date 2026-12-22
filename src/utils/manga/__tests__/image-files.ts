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

/** A JPEG, with an EXIF orientation when given (6 turns it a quarter). */
export function jpegFile(width: number, height: number, orientation?: number) {
  const exif =
    orientation === undefined
      ? []
      : [
          ...[0xff, 0xe1],
          ...u16be(2 + 6 + 8 + 2 + 12 + 4),
          ...Array.from("Exif\0\0", (char) => char.charCodeAt(0)),
          // Big-endian TIFF header, its first directory right after it.
          ...Array.from("MM", (char) => char.charCodeAt(0)),
          ...u16be(42),
          ...u32be(8),
          ...u16be(1),
          // Orientation, a SHORT, one of them.
          ...u16be(0x0112),
          ...u16be(3),
          ...u32be(1),
          ...u16be(orientation),
          ...u16be(0),
          ...u32be(0),
        ]
  return bytes(
    [0xff, 0xd8],
    exif,
    // A quantisation table first, as cameras write.
    [0xff, 0xdb, ...u16be(4), 0, 0],
    [0xff, 0xc0, ...u16be(17), 8, ...u16be(height), ...u16be(width), 3],
    new Uint8Array(12),
  )
}

function pngChunk(type: string, data: number[]) {
  return bytes(u32be(data.length), type, data, [0, 0, 0, 0])
}

export function pngFile(width: number, height: number, animated = false) {
  return bytes(
    "\x89PNG\r\n\x1A\n",
    pngChunk("IHDR", [...u32be(width), ...u32be(height), 8, 6, 0, 0, 0]),
    animated ? pngChunk("acTL", [...u32be(2), ...u32be(0)]) : [],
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
