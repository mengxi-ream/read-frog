import type { ChatToolOutput, ChatUIMessage } from "./types"

/**
 * Web addresses as Chat's `read_url` takes them. The tool reads only an address
 * the conversation already has, so that the model, or a page that talks it
 * into it, cannot make up one that carries the user's notes or messages to a
 * server in its path or query: what the model may read is what the user wrote,
 * the page their message came from, and what pages brought back. Nothing the
 * model wrote counts, not even when a tool says it back.
 */

/**
 * `http://` or `https://`, then everything up to a space or a character no
 * address has as it is written: ASCII ones, and the full-width punctuation,
 * brackets and quotes of Chinese, Japanese and Korean text, which an input
 * method writes right after an address (`https://example.com/a，谢谢`).
 */
const ADDRESS_IN_TEXT =
  /https?:\/\/[^\s<>"'`\\^{|}\u2018-\u201f\u2026\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]+/gi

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
 * path's last `/`. `URL` has already made some of the rest alike: the host's
 * case, a port that is the default, and a character it escapes itself (a
 * space, 青) written as it is or %-escaped in capitals. Other escapes stay
 * as written: `%e9` is not `%E9`, nor `%28` `(`.
 */
export function webAddressKey(url: URL): string {
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : ""
  return `${url.host}${path}${url.search}`
}

/**
 * The keys of the addresses in `text`. Text glued to an address in a language
 * without spaces (`https://example.com/aを要約して`) cannot be told from the
 * address, so an address with a character outside ASCII also gives the key of
 * what comes before that character: only ever less than was written.
 */
function keysIn(text: string): string[] {
  const keys: string[] = []
  for (const address of findWebAddresses(text)) {
    const url = parseWebAddress(address)
    if (url) keys.push(webAddressKey(url))
    const firstNonAscii = address.search(/[\u{80}-\u{10ffff}]/u)
    if (firstNonAscii === -1) continue
    const before = parseWebAddress(trimAddress(address.slice(0, firstNonAscii)))
    if (before) keys.push(webAddressKey(before))
  }
  return keys
}

/** Every string in a tool call's input, however deep. */
function stringsIn(value: unknown, into: string[] = []): string[] {
  if (typeof value === "string") into.push(value)
  else if (Array.isArray(value)) for (const item of value) stringsIn(item, into)
  else if (typeof value === "object" && value !== null)
    for (const item of Object.values(value)) stringsIn(item, into)
  return into
}

/**
 * The tools whose results bring in what the model did not write: the page
 * beside the chat, and pages on the web. Not the notebook tools, whose notes
 * the model may have written itself.
 */
const PAGE_TOOLS = new Set(["read_page", "read_url"])

interface PageToolCall {
  input: unknown
  output: ChatToolOutput
}

/** A page tool's call that brought back what it read, or null for any other part. */
function pageToolCallOf(part: ChatUIMessage["parts"][number]): PageToolCall | null {
  const name =
    part.type === "dynamic-tool"
      ? part.toolName
      : part.type.startsWith("tool-")
        ? part.type.slice("tool-".length)
        : null
  if (name === null || !PAGE_TOOLS.has(name)) return null
  const { state, input, output } = part as { state?: string; input?: unknown; output?: unknown }
  if (state !== "output-available" || typeof output !== "object" || output === null) return null
  const result = output as ChatToolOutput
  // A failure says back what was asked for, and brings in nothing.
  if (typeof result.text !== "string" || result.isError === true) return null
  return { input, output: result }
}

/**
 * The addresses a conversation has, as `webAddressKey` gives them: in what the
 * user wrote and selected, the pages their messages came from, and what the
 * page tools read. Not in what the model wrote itself, which a tool's result
 * can say back: an address in a call's own input (a `find` that matched
 * nothing is said back) does not count from its result.
 */
export function seenWebAddresses(messages: readonly ChatUIMessage[]): Set<string> {
  const keys = new Set<string>()
  for (const message of messages) {
    for (const part of message.parts) {
      if (message.role === "user") {
        const text =
          part.type === "text"
            ? part.text
            : part.type === "data-page"
              ? part.data.url
              : part.type === "data-selection"
                ? part.data.text
                : null
        if (text !== null) for (const key of keysIn(text)) keys.add(key)
        continue
      }
      const call = pageToolCallOf(part)
      if (!call) continue
      const asked = new Set(stringsIn(call.input).flatMap(keysIn))
      const found = [call.output.text, ...(call.output.sources ?? []).map((source) => source.url)]
      for (const key of found.flatMap(keysIn)) if (!asked.has(key)) keys.add(key)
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
