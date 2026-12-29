const NON_ALIGNING_PATTERN = /[\p{P}\p{S}\s]/gu

/** What is left of a text to compare a model's copy with: it adds punctuation and capitals. */
export function normalizeForAlignment(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(NON_ALIGNING_PATTERN, "")
}
