export type MangaImageType = "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "image/avif"

export interface MangaImageInfo {
  type: MangaImageType
  /** As the browser shows it: a JPEG's EXIF orientation applied, as the server applies it too. */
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

/** EXIF orientations 5 to 8 turn the picture a quarter, which swaps its sides. */
function readJpegOrientation(bytes: Uint8Array, app1: number, length: number): number {
  const tiff = app1 + 6
  if (ascii(bytes, app1, 4) !== "Exif" || tiff + 8 > app1 + length) return 1
  const little = ascii(bytes, tiff, 2) === "II"
  const u16 = (at: number) => (little ? u16le(bytes, at) : u16be(bytes, at))
  const u32 = (at: number) =>
    little
      ? (bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0
      : u32be(bytes, at)
  const ifd = tiff + u32(tiff + 4)
  if (ifd + 2 > bytes.length) return 1
  const entries = u16(ifd)
  for (let index = 0; index < entries; index++) {
    const entry = ifd + 2 + index * 12
    if (entry + 12 > bytes.length) break
    if (u16(entry) === 0x0112) return u16(entry + 8)
  }
  return 1
}

function readJpeg(bytes: Uint8Array): MangaImageInfo | null {
  let at = 2
  let orientation = 1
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
    if (marker === 0xe1) orientation = readJpegOrientation(bytes, at + 4, length - 2)
    // Start of frame, any kind: not DHT (C4), JPG (C8) or DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = u16be(bytes, at + 5)
      const width = u16be(bytes, at + 7)
      const turned = orientation >= 5 && orientation <= 8
      return {
        type: "image/jpeg",
        width: turned ? height : width,
        height: turned ? width : height,
        animated: false,
      }
    }
    at += 2 + length
  }
  return null
}

function readPng(bytes: Uint8Array): MangaImageInfo | null {
  if (bytes.length < 24 || ascii(bytes, 12, 4) !== "IHDR") return null
  let animated = false
  let at = 8
  while (at + 8 <= bytes.length) {
    const type = ascii(bytes, at + 4, 4)
    // An animated PNG says so before its first image data.
    if (type === "acTL") animated = true
    if (type === "IDAT" || type === "IEND") break
    at += 12 + u32be(bytes, at)
  }
  return { type: "image/png", width: u32be(bytes, 16), height: u32be(bytes, 20), animated }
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

/** The first `ispe` (image spatial extents) box under `meta`, which has the picture's size. */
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
