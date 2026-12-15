import type { ChatToolOutput, ChatUIMessage } from "./types"

/**
 * Web addresses as Chat's `read_url` takes them. The tool reads only an address
 * the conversation already has, so that a page, a search result or the model
 * itself cannot make up one that carries the user's notes or messages to a
 * server in its path or query: what the model may read is what the user wrote,
 * the page their message came from, and what tools brought back.
 */

/** `http://` or `https://`, then everything up to a space or a character no address has. */
const ADDRESS_IN_TEXT = /https?:\/\/[^\s<>"'`\\^{|}]+/gi

/** What may end a sentence after an address, and so is no part of it. */
const TRAILING_PUNCTUATION = /[.,;:!?'"*_~]+$/

function count(text: string, character: string): number {
  return text.split(character).length - 1
}

/**
 * An address as it stands in text, without what follows it there: a sentence's
 * full stop, or the bracket of the Markdown link or the parenthesis it is in.
 * A bracket the address opened itself stays, as in
 * `https://en.wikipedia.org/wiki/Frog_(disambiguation)`.
 */
function trimAddress(candidate: string): string {
  let address = candidate
  for (;;) {
    const trimmed = address.replace(TRAILING_PUNCTUATION, "")
    const last = trimmed.at(-1)
    const opener = last === ")" ? "(" : last === "]" ? "[" : null
    if (opener && count(trimmed, last!) > count(trimmed, opener)) {
      address = trimmed.slice(0, -1)
      continue
    }
    return trimmed
  }
}

/** Every web address in `text`, as written. */
export function findWebAddresses(text: string): string[] {
  return [...text.matchAll(ADDRESS_IN_TEXT)].map((match) => trimAddress(match[0]))
}

/** An `http:` or `https:` address, or null for anything else. */
export function parseWebAddress(address: string): URL | null {
  try {
    const url = new URL(address.trim())
    return url.protocol === "http:" || url.protocol === "https:" ? url : null
  } catch {
    return null
  }
}

/**
 * What two addresses of one page have in common: `http:` and `https:` alike,
 * without what follows `#`, which names a place in the page, and without a
 * path's last `/`. `URL` has already made the rest alike: the host's case, a
 * port that is the default, characters written as they are or %-escaped.
 */
export function webAddressKey(url: URL): string {
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : ""
  return `${url.host}${path}${url.search}`
}

function addKeys(keys: Set<string>, text: string): void {
  for (const address of findWebAddresses(text)) {
    const url = parseWebAddress(address)
    if (url) keys.add(webAddressKey(url))
  }
}

function toolOutputOf(part: ChatUIMessage["parts"][number]): ChatToolOutput | null {
  if (part.type !== "dynamic-tool" && !part.type.startsWith("tool-")) return null
  const { state, output } = part as { state?: string; output?: unknown }
  if (state !== "output-available" || typeof output !== "object" || output === null) return null
  return typeof (output as ChatToolOutput).text === "string" ? (output as ChatToolOutput) : null
}

/**
 * The addresses a conversation has, as `webAddressKey` gives them: in what the
 * user wrote and selected, the pages their messages came from, and every tool
 * result. Not in what the model wrote itself.
 */
export function seenWebAddresses(messages: readonly ChatUIMessage[]): Set<string> {
  const keys = new Set<string>()
  for (const message of messages) {
    for (const part of message.parts) {
      if (message.role === "user") {
        if (part.type === "text") addKeys(keys, part.text)
        else if (part.type === "data-page") addKeys(keys, part.data.url)
        else if (part.type === "data-selection") addKeys(keys, part.data.text)
        continue
      }
      const output = toolOutputOf(part)
      if (!output) continue
      addKeys(keys, output.text)
      for (const source of output.sources ?? []) addKeys(keys, source.url)
    }
  }
  return keys
}

/** The four numbers of an IPv4 address, or null for any other host. */
function ipv4Of(host: string): number[] | null {
  const parts = host.split(".")
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return null
  const numbers = parts.map(Number)
  return numbers.every((number) => number <= 255) ? numbers : null
}

function isPrivateIpv4([a, b]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b! >= 64 && b! <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b! >= 16 && b! <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a! >= 224
  )
}

/** The IPv4 address an IPv6 one maps, as `URL` writes it (`::ffff:7f00:1`), or null. */
function mappedIpv4(host: string): number[] | null {
  const match = /^::ffff:([\da-f]{1,4}):([\da-f]{1,4})$/.exec(host)
  if (!match) return null
  const high = Number.parseInt(match[1]!, 16)
  const low = Number.parseInt(match[2]!, 16)
  return [high >> 8, high & 0xff, low >> 8, low & 0xff]
}

function isPrivateIpv6(host: string): boolean {
  const mapped = mappedIpv4(host)
  if (mapped) return isPrivateIpv4(mapped)
  return (
    host === "::" ||
    host === "::1" ||
    // Unique local (fc00::/7) and link-local (fe80::/10).
    /^f[cd][\da-f]{0,2}:/.test(host) ||
    /^fe[89ab][\da-f]?:/.test(host)
  )
}

const LOCAL_NAME_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa", ".lan"]

/**
 * Whether an address is on the user's own computer or network: their router,
 * a printer, a service on their machine. A page could point the model at one,
 * and reading it from the user's browser would carry what it says out to the
 * model. A host name of one word, which only a local network can resolve, is
 * one of them. An address that a public name resolves to is not seen here.
 */
export function isLocalNetworkAddress(url: URL): boolean {
  const host = url.hostname.toLowerCase().replace(/\.$/, "")
  if (host.startsWith("[")) return isPrivateIpv6(host.slice(1, -1))
  const ipv4 = ipv4Of(host)
  if (ipv4) return isPrivateIpv4(ipv4)
  return (
    host === "localhost" ||
    !host.includes(".") ||
    LOCAL_NAME_SUFFIXES.some((suffix) => host.endsWith(suffix))
  )
}
