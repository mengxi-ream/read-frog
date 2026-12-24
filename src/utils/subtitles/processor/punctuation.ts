const SENTENCE_END_MARKS = ".．?!…。？！؟۔।॥።។៕။"
const CLAUSE_END_MARKS = `${SENTENCE_END_MARKS},;:，、；：،؛፣፤၊`
const CLOSING_MARKS = "[\\p{Pe}\\p{Pf}\"']*$"

/** Stricter than SENTENCE_END_PATTERN, which also takes a comma. */
export const FULL_STOP_PATTERN = new RegExp(`[${SENTENCE_END_MARKS}]${CLOSING_MARKS}`, "u")
export const CLAUSE_END_PATTERN = new RegExp(`[${CLAUSE_END_MARKS}]${CLOSING_MARKS}`, "u")
