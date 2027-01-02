import { extractLayoutStyles, LAYOUT_CALL_FILTERS } from "@read-frog/layout-engine/contract"

// Whether a layout calls a function (`| call`, `| action`), which a build from
// before functions cannot run. `analyzeLayout` (`usage.ts`) knows by parsing
// the layout, but cloud sync asks in code that every page loads, and the parser
// is 100 KB. So this splits the Liquid as the engine's tokenizer does, and reads
// no more than tells a call from the same words in text, a string, a comment or
// a raw block. Its tests hold it to the engine's answer.
//
// A layout that does not parse is read the same way. The options page saves one
// as it is typed: taken for one without calls, it would go to older builds in
// place of the layout they keep.

/** The characters of a name in Liquid. */
const WORD = String.raw`(?:[\w?-]|(?![\s\u180e\u201c\u201d])[\u0080-\uffff])`
/** A quoted string. One left open goes to the end. */
const STRING = String.raw`"(?:\\[^]|[^"\\])*(?:"|\\?$)|'(?:\\[^]|[^'\\])*(?:'|\\?$)`

/** A raw block, a tag, which ends at its first `%}` even in a string, or an output. */
const TOKENS = new RegExp(
  [
    String.raw`\{%-?\s*raw(?:-|(?!${WORD})[^]*?)%\}[^]*?(?:\{%-?\s*endraw(?:-|(?!${WORD})(?:(?!\{%)[^])*?)%\}|$)`,
    String.raw`\{%-?(?<tag>[^]*?)-?(?:%\}|$)`,
    String.raw`\{\{-?(?<output>(?:${STRING}|(?!-?\}\})[^"'])*)-?(?:\}\}|$)`,
  ].join("|"),
  "g",
)
const TAG = new RegExp(String.raw`^\s*(?<name>#|${WORD}*)(?<args>[^]*)$`)
const STRINGS_AND_FILTERS = new RegExp(String.raw`${STRING}|\|\s*(?<filter>${WORD}*)`, "g")

/** The tags whose value takes filters. */
const VALUE_TAGS = new Set(["assign", "if", "elsif", "unless", "case"])

function callsInValue(value: string): boolean {
  return [...value.matchAll(STRINGS_AND_FILTERS)].some(
    ({ groups }) =>
      groups?.filter !== undefined && Object.hasOwn(LAYOUT_CALL_FILTERS, groups.filter),
  )
}

function callsInTokens(tokens: Iterable<{ tag?: string; output?: string }>): boolean {
  let openComments = 0
  for (const { tag, output } of tokens) {
    const { name = "", args = "" } = (tag !== undefined && TAG.exec(tag)?.groups) || {}
    if (name === "comment") {
      openComments++
    } else if (name === "endcomment") {
      openComments = Math.max(0, openComments - 1)
    } else if (openComments > 0) {
      continue
    } else if (name === "liquid") {
      // Each line is a tag of its own.
      if (callsInTokens(args.split("\n").map((line) => ({ tag: line })))) return true
    } else if (callsInValue(output ?? (VALUE_TAGS.has(name) ? args : ""))) {
      return true
    }
  }
  return false
}

export function layoutUsesCalls(source: string): boolean {
  const tokens = extractLayoutStyles(source).markup.matchAll(TOKENS)
  return callsInTokens([...tokens].map(({ groups }) => groups ?? {}))
}
