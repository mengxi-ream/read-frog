const SENTENCE_END_MARKS = ".．?!…。？！؟۔।॥։።፧។៕။"
const CLOSING_MARKS = "[\\p{Pe}\\p{Pf}\"']*$"

const SENTENCE_END_PATTERN = new RegExp(`[${SENTENCE_END_MARKS}]${CLOSING_MARKS}`, "u")
const CLAUSE_END_PATTERN = new RegExp(
  `[${SENTENCE_END_MARKS}\\p{Terminal_Punctuation}]${CLOSING_MARKS}`,
  "u",
)

const ABBREVIATION_PATTERN = /([\p{L}.]+)\.$/u
/** "J.", "U.S." and "Ph.D.", but not "I.", which ends a sentence more often than it is a name. */
const INITIALS_PATTERN = /^(?:(?!I$)\p{Lu}|\p{L}{1,2}(?:\.\p{L}{1,2})+)$/u
/** Those of the AI subtitles server, but for "no.": in speech that is nearly always the word. */
const ABBREVIATIONS: ReadonlySet<string> = new Set(
  "mr mrs ms dr prof st mt jr sr inc ltd co vs fig approx ave blvd dept est".split(" "),
)

function endsWithAbbreviation(text: string): boolean {
  const word = ABBREVIATION_PATTERN.exec(text)?.[1]
  return !!word && (INITIALS_PATTERN.test(word) || ABBREVIATIONS.has(word.toLowerCase()))
}

export function endsSentence(text: string): boolean {
  const trimmed = text.trimEnd()
  return SENTENCE_END_PATTERN.test(trimmed) && !endsWithAbbreviation(trimmed)
}

export function endsClause(text: string): boolean {
  const trimmed = text.trimEnd()
  return CLAUSE_END_PATTERN.test(trimmed) && !endsWithAbbreviation(trimmed)
}
