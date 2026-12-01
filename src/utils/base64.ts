// Extension messaging carries JSON only in Chrome, so bytes cross it as base64.

// String.fromCharCode takes its bytes as arguments, so a large buffer goes in
// pieces small enough for the engine's argument limit.
const CHAR_CODE_CHUNK = 0x8000

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  for (let index = 0; index < bytes.length; index += CHAR_CODE_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(index, index + CHAR_CODE_CHUNK))
  }
  return btoa(binary)
}

export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}
