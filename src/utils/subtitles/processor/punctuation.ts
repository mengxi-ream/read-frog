const SENTENCE_END_MARKS = ".．?!…。？！؟۔।॥։።፧។៕။"
const CLOSING_MARKS = "[\\p{Pe}\\p{Pf}\"']*"
/** Elsewhere ";" ends a clause. "\u037E" is the same mark with a code of its own. */
const GREEK_QUESTION = `\\p{Script=Greek}\\p{M}*${CLOSING_MARKS}[;\u037E]`

const SENTENCE_END_PATTERN = new RegExp(
  `(?:[${SENTENCE_END_MARKS}]|${GREEK_QUESTION})${CLOSING_MARKS}$`,
  "u",
)
const CLAUSE_END_PATTERN = new RegExp(
  `[${SENTENCE_END_MARKS}\\p{Terminal_Punctuation}]${CLOSING_MARKS}$`,
  "u",
)

/** The last word, when it is letters alone and ends in a full stop: not "4K." or "c'est." */
const DOTTED_WORD_PATTERN = /(?:^|[\s\p{Ps}\p{Pi}"—–])([\p{L}.]+)\.$/u
/** "J.", "U.S." and "Ph.D.", but not "I.", which ends a sentence more often than it is a name. */
const INITIALS_PATTERN = /^(?:(?!I$)\p{Lu}|\p{L}{1,2}(?:\.\p{L}{1,2})+)$/u
/**
 * Those of the AI subtitles server, but for "no." and "est.", which are nearly always the English
 * and the French word. One with a capital here is a word of some language without it: the French
 * "prof", the Polish "co", the Spanish "ave".
 */
const ABBREVIATIONS: ReadonlySet<string> = new Set(
  "mr mrs ms dr st mt jr sr inc ltd vs fig approx blvd dept Prof Co Ave".split(" "),
)

function endsWithAbbreviation(text: string): boolean {
  const word = DOTTED_WORD_PATTERN.exec(text)?.[1]
  if (!word) return false
  return (
    INITIALS_PATTERN.test(word) || ABBREVIATIONS.has(word) || ABBREVIATIONS.has(word.toLowerCase())
  )
}

export function endsSentence(text: string): boolean {
  const trimmed = text.trimEnd()
  return SENTENCE_END_PATTERN.test(trimmed) && !endsWithAbbreviation(trimmed)
}

export function endsClause(text: string): boolean {
  const trimmed = text.trimEnd()
  return CLAUSE_END_PATTERN.test(trimmed) && !endsWithAbbreviation(trimmed)
}
