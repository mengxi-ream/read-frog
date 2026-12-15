import type { ChatToolOutput, ChatUIMessage } from "./types"
import { env } from "@/env"

/**
 * Web addresses as Chat's `read_url` takes them. The tool reads only an address
 * the conversation already has, so that the model, or a page that talks it
 * into it, cannot make up one that carries the user's notes or messages to a
 * server in its path or query: what the model may read is what the user wrote,
 * the page their message came from, and what pages and searches brought back.
 * Nothing the model wrote counts, not even when a tool says it back.
 */

/**
 * `http://` or `https://`, then everything up to a space or an ASCII character
 * no address has as it is written. A double quote is one, so an address that a
 * tool says back to the model in quotes ends where the model's words end. It
 * never runs over the `](` between a Markdown link's text and its address
 * either, as in `[https://example.com/a](https://example.com/a)`.
 */
const ADDRESS = /https?:\/\/(?:(?!\]\()[^\s<>"`\\^{|}])+/gi

/**
 * The same, stopping also where the text around an address probably ends it:
 * at an apostrophe, and at the full-width punctuation, brackets and quotes of
 * Chinese, Japanese and Korean text, which an input method writes right after
 * an address (`https://example.com/a，谢谢`). An address can have these as well
 * (`…/what's-new`, `…/wiki/复仇者联盟4：终局之战`), so both readings count.
 */
const ADDRESS_IN_SENTENCE =
  /https?:\/\/(?:(?!\]\()[^\s<>"'`\\^{|}\u2018-\u201f\u2026\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65])+/gi

/**
 * A Markdown escape: a backslash before an ASCII punctuation character, which
 * it stands for, or `&amp;` before what would read as a character reference
 * (`&amp;copy;` for `&copy;`). Defuddle, which writes pages as Markdown for
 * Chat, escapes `_` and `*` in text (`Common\_frog`), and a bracket or a
 * backslash in a link's address (`Frog_\(disambiguation\)`).
 */
const MARKDOWN_ESCAPE = /\\([!-/:-@[-`{-~])|&amp;(?=#\d+;|#x[\da-f]+;|[a-z][\da-z]*;)/gi

/**
 * The address of a Markdown link, after its `](`: `[text](address)`,
 * `[text](address "title")` or `[text](<address>)`. It has Markdown's escapes
 * (`\(`) and brackets that open and close inside it (`Frog_(disambiguation)`).
 * The `<…>` form keeps spaces and ends at its `>`; the other ends at a space or
 * at the bracket that closes the link. Neither goes past a double quote, not
 * even one escaped as `\"`, so an address a tool says back in quotes ends
 * where the quotes do.
 */
const LINK_ADDRESS =
  /\]\((?:<((?:\\[!#-/:-@[-`{-~]|[^\\\n<>"])*)>|((?:\\[!#-/:-@[-`{-~]|[^\\\s"<>()]|\((?:\\[!#-/:-@[-`{-~]|[^\\\s"<>()])*\))+))/g

/**
 * What may end a sentence after an address. One reading of an address leaves
 * it off and another keeps it (`addressesIn`), as `…/wiki/Yahoo!` has it.
 */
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

/** `text` as Markdown means it, its escapes undone: `Common\_frog` is `Common_frog`. */
function unescapeMarkdown(text: string): string {
  return text.replace(MARKDOWN_ESCAPE, (_escape, punctuation?: string) => punctuation ?? "&")
}

/**
 * Every web address `text` can be read to have. Where an address ends cannot
 * always be told from the text: by the punctuation of the sentence it is in,
 * or by text glued to it in a language without spaces
 * (`https://example.com/aを要約して`). So each reading counts: as written and
 * as Markdown means it, by `ADDRESS` and by `ADDRESS_IN_SENTENCE`, with and
 * without what may end a sentence, and for an address with a character
 * outside ASCII, also what comes before that character. A Markdown link's
 * address is read as the link has it, with nothing to trim (`…/wiki/Yahoo!`).
 * Every one of them is in the text, so the model can read none it does not have.
 */
function addressesIn(text: string): Set<string> {
  const addresses = new Set<string>()
  for (const [, pointed, plain] of text.matchAll(LINK_ADDRESS)) {
    addresses.add(unescapeMarkdown(pointed ?? plain ?? ""))
  }
  for (const reading of new Set([text, unescapeMarkdown(text)])) {
    for (const pattern of [ADDRESS, ADDRESS_IN_SENTENCE]) {
      for (const [written] of reading.matchAll(pattern)) {
        const firstNonAscii = written.search(/[\u{80}-\u{10ffff}]/u)
        const before = firstNonAscii === -1 ? [] : [written.slice(0, firstNonAscii)]
        for (const address of [written, ...before]) {
          addresses.add(address)
          addresses.add(trimAddress(address))
        }
      }
    }
  }
  return addresses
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

/** The keys of the addresses `text` can be read to have (`addressesIn`). */
function keysIn(text: string): string[] {
  const keys = new Set<string>()
  for (const address of addressesIn(text)) {
    const url = parseWebAddress(address)
    if (url) keys.add(webAddressKey(url))
  }
  return [...keys]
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
 * beside the chat, pages on the web, and what a search found. Not the
 * notebook tools, whose notes the model may have written itself.
 */
const READING_TOOLS = new Set(["read_page", "read_url", "web_search"])

interface ReadingToolCall {
  name: string
  input: unknown
  output: ChatToolOutput
}

/** A reading tool's call that brought back what it read, or null for any other part. */
function readingToolCallOf(part: ChatUIMessage["parts"][number]): ReadingToolCall | null {
  const name =
    part.type === "dynamic-tool"
      ? part.toolName
      : part.type.startsWith("tool-")
        ? part.type.slice("tool-".length)
        : null
  if (name === null || !READING_TOOLS.has(name)) return null
  const { state, input, output } = part as { state?: string; input?: unknown; output?: unknown }
  if (state !== "output-available" || typeof output !== "object" || output === null) return null
  const result = output as ChatToolOutput
  // A failure says back what was asked for, and brings in nothing.
  if (typeof result.text !== "string" || result.isError === true) return null
  return { name, input, output: result }
}

/**
 * Whether a page is on Read Frog's own site. Its pages show the user's notes,
 * which the model may have written itself with the notebook tools, in this
 * conversation or an earlier one.
 */
function isReadFrogPage(url: string): boolean {
  try {
    return env.WXT_OFFICIAL_SITE_ORIGINS.includes(new URL(url).origin)
  } catch {
    return false
  }
}

/**
 * The addresses a conversation has, as `webAddressKey` gives them: in what the
 * user wrote and selected, the pages their messages came from, and what the
 * reading tools read or found. Not in what the model wrote itself. So the
 * reading tools do not say what they were asked back: cut to fit the step, a
 * result could keep the start of an address the model wrote, which nothing
 * here could tell from the page's. And an address in a call's own input, as
 * written or as JSON writes it, does not count from its result, for a tool
 * that does say its input back whole, in double quotes, where every reading
 * of an address stops.
 *
 * Nor what read_page reads on Read Frog's own site, which shows the notes the
 * model wrote: such a note could hold an address it made up. read_page reads
 * the page of the user's latest message, and nothing when it came without one.
 */
export function seenWebAddresses(messages: readonly ChatUIMessage[]): Set<string> {
  const keys = new Set<string>()
  /** The page the user's latest message came from. */
  let page: string | null = null
  for (const message of messages) {
    if (message.role === "user") page = null
    for (const part of message.parts) {
      if (message.role === "user") {
        if (part.type === "data-page") page = part.data.url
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
      const call = readingToolCallOf(part)
      if (!call || (call.name === "read_page" && page !== null && isReadFrogPage(page))) continue
      const asked = new Set(
        stringsIn(call.input)
          .flatMap((string) => [string, JSON.stringify(string)])
          .flatMap(keysIn),
      )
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

/**
 * Names the public internet does not resolve, which a network may give its own
 * machines: the special-use names (`.localhost`, `.local`, `.home.arpa`,
 * `.test`, `.invalid`, `.example`), `.internal`, which is kept for this, and
 * the names networks most often use for it, some never to be given out for the
 * same reason (`.corp`, `.home`, `.mail`).
 */
const LOCAL_NAME_SUFFIXES = [
  ".localhost",
  ".local",
  ".home.arpa",
  ".test",
  ".invalid",
  ".example",
  ".internal",
  ".localdomain",
  ".lan",
  ".corp",
  ".home",
  ".mail",
  ".intranet",
  ".private",
]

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
