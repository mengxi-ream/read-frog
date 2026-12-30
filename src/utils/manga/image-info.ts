export type MangaImageType = "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "image/avif"

export interface MangaImageInfo {
  type: MangaImageType
  /**
   * As the browser shows it, and the server too: a JPEG or a PNG is turned by its EXIF. Only
   * Safari turns a WebP as well. For an AVIF, what its file says first, which may be the size of a
   * tile; how it is turned isn't read.
   */
  width: number
  height: number
  animated: boolean
}

function ascii(bytes: Uint8Array, at: number, length: number): string {
  let text = ""
  for (let index = at; index < at + length && index < bytes.length; index++) {
    text += String.fromCharCode(bytes[index]!)
  }
  return text
}

function u16be(bytes: Uint8Array, at: number) {
  return (bytes[at]! << 8) | bytes[at + 1]!
}

function u32be(bytes: Uint8Array, at: number) {
  return (
    ((bytes[at]! << 24) >>> 0) + ((bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!)
  )
}

function u16le(bytes: Uint8Array, at: number) {
  return bytes[at]! | (bytes[at + 1]! << 8)
}

function u24le(bytes: Uint8Array, at: number) {
  return bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16)
}

/** Whether an EXIF block, a TIFF file, turns its picture a quarter: its orientation is 5 to 8. */
function isOnItsSide(exif: Uint8Array): boolean {
  const little = ascii(exif, 0, 2) === "II"
  const u16 = (at: number) => (little ? u16le(exif, at) : u16be(exif, at))
  const u32 = (at: number) =>
    little ? (u16le(exif, at) | (u16le(exif, at + 2) << 16)) >>> 0 : u32be(exif, at)
  // Its first directory: the number of entries, then those, 12 bytes each.
  const first = u32(4) + 2
  const end = Math.min(first + u16(first - 2) * 12, exif.length)
  for (let entry = first; entry < end; entry += 12) {
    // The orientation, as one SHORT: Chrome, Firefox and the server take no other form of it.
    if (u16(entry) !== 0x0112 || u16(entry + 2) !== 3 || u32(entry + 4) !== 1) continue
    const orientation = u16(entry + 8)
    return orientation >= 5 && orientation <= 8
  }
  return false
}

function shownSize(width: number, height: number, exif: Uint8Array | undefined) {
  return exif && isOnItsSide(exif) ? { width: height, height: width } : { width, height }
}

function readJpeg(bytes: Uint8Array): MangaImageInfo | null {
  let at = 2
  let exif: Uint8Array | undefined
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) {
      at++
      continue
    }
    const marker = bytes[at + 1]!
    if (marker === 0xff) {
      at++
      continue
    }
    // Markers with no length: restart markers, start and end of image.
    if ((marker >= 0xd0 && marker <= 0xd9) || marker === 0x01) {
      at += 2
      continue
    }
    const length = u16be(bytes, at + 2)
    // The first EXIF block says how it is turned. XMP comes in blocks of the same marker.
    if (marker === 0xe1 && ascii(bytes, at + 4, 6) === "Exif\0\0") {
      exif ??= bytes.subarray(at + 10, at + 2 + length)
    }
    // Start of frame, any kind: not DHT (C4), JPG (C8) or DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const size = shownSize(u16be(bytes, at + 7), u16be(bytes, at + 5), exif)
      return { type: "image/jpeg", ...size, animated: false }
    }
    at += 2 + length
  }
  return null
}

function readPng(bytes: Uint8Array): MangaImageInfo | null {
  if (bytes.length < 24 || ascii(bytes, 12, 4) !== "IHDR") return null
  let animated = false
  let exif: Uint8Array | undefined
  let at = 8
  while (at + 8 <= bytes.length) {
    const type = ascii(bytes, at + 4, 4)
    // An animated PNG says so before its first image data, and so does a turned one.
    if (type === "acTL") animated = true
    if (type === "eXIf") exif ??= bytes.subarray(at + 8, at + 8 + u32be(bytes, at))
    if (type === "IDAT" || type === "IEND") break
    at += 12 + u32be(bytes, at)
  }
  return {
    type: "image/png",
    ...shownSize(u32be(bytes, 16), u32be(bytes, 20), exif),
    animated,
  }
}

function readGif(bytes: Uint8Array): MangaImageInfo | null {
  if (bytes.length < 13) return null
  const width = u16le(bytes, 6)
  const height = u16le(bytes, 8)
  let at = 13
  // The global colour table follows the screen descriptor.
  if (bytes[10]! & 0x80) at += 3 * 2 ** ((bytes[10]! & 0x07) + 1)
  let frames = 0
  const skipSubBlocks = () => {
    while (at < bytes.length && bytes[at] !== 0) at += bytes[at]! + 1
    at++
  }
  while (at < bytes.length && frames < 2) {
    const block = bytes[at]
    if (block === 0x3b) break
    if (block === 0x21) {
      at += 2
      skipSubBlocks()
    } else if (block === 0x2c) {
      frames++
      const packed = bytes[at + 9]!
      at += 10
      if (packed & 0x80) at += 3 * 2 ** ((packed & 0x07) + 1)
      // The LZW minimum code size, then the image data.
      at++
      skipSubBlocks()
    } else {
      break
    }
  }
  return { type: "image/gif", width, height, animated: frames > 1 }
}

function readWebp(bytes: Uint8Array): MangaImageInfo | null {
  if (bytes.length < 30) return null
  const chunk = ascii(bytes, 12, 4)
  if (chunk === "VP8X") {
    return {
      type: "image/webp",
      width: u24le(bytes, 24) + 1,
      height: u24le(bytes, 27) + 1,
      animated: (bytes[20]! & 0x02) !== 0,
    }
  }
  if (chunk === "VP8 ") {
    return {
      type: "image/webp",
      width: u16le(bytes, 26) & 0x3fff,
      height: u16le(bytes, 28) & 0x3fff,
      animated: false,
    }
  }
  if (chunk === "VP8L") {
    const bits = (bytes[21]! | (bytes[22]! << 8) | (bytes[23]! << 16) | (bytes[24]! << 24)) >>> 0
    return {
      type: "image/webp",
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
      animated: false,
    }
  }
  return null
}

/**
 * The first `ispe` (image spatial extents) box under `meta`: the picture's size, or that of its
 * first tile.
 */
function findIspe(bytes: Uint8Array, start: number, end: number): [number, number] | null {
  let at = start
  while (at + 8 <= end) {
    let size = u32be(bytes, at)
    const type = ascii(bytes, at + 4, 4)
    let header = 8
    if (size === 1) {
      size = u32be(bytes, at + 12)
      header = 16
    } else if (size === 0) {
      size = end - at
    }
    if (size < header) return null
    if (type === "ispe") return [u32be(bytes, at + 12), u32be(bytes, at + 16)]
    if (type === "meta") {
      // A full box: four bytes of version and flags before its children.
      const found = findIspe(bytes, at + header + 4, at + size)
      if (found) return found
    } else if (type === "iprp" || type === "ipco") {
      const found = findIspe(bytes, at + header, at + size)
      if (found) return found
    }
    at += size
  }
  return null
}

function readAvif(bytes: Uint8Array): MangaImageInfo | null {
  const brand = ascii(bytes, 8, 4)
  const size = findIspe(bytes, 0, bytes.length)
  if (!size) return null
  return { type: "image/avif", width: size[0], height: size[1], animated: brand === "avis" }
}

/** What an image file is and how big, from its first bytes; null for a format the server does not take. */
export function readMangaImageInfo(bytes: Uint8Array): MangaImageInfo | null {
  if (bytes.length < 12) return null
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return readJpeg(bytes)
  if (ascii(bytes, 0, 8) === "\x89PNG\r\n\x1A\n") return readPng(bytes)
  if (ascii(bytes, 0, 4) === "GIF8") return readGif(bytes)
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return readWebp(bytes)
  if (ascii(bytes, 4, 4) === "ftyp" && ["avif", "avis"].includes(ascii(bytes, 8, 4))) {
    return readAvif(bytes)
  }
  return null
}
