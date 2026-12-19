// A Maimemo notepad's content is text. In chapter mode it starts with `#`:
// each `# name` line starts a chapter, and the words under it come one per
// line. Content that does not start with `#` is in text mode, where Maimemo
// picks out what words it can and a `#` line is no chapter (its API spec,
// checked 2026-12-14).

/** The reader's local date, as the name of the chapter a day's words go under. */
export function formatNotepadChapterDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The content a new notepad starts with: the day's chapter and its words. */
export function createNotepadContent(words: readonly string[], chapter: string): string {
  return [`# ${chapter}`, ...words].join("\n")
}

function isChapterMode(content: string): boolean {
  return content.trimStart().startsWith("#")
}

/**
 * `content` with `words` added: under the chapter named `chapter`, at its
 * end, made at the end of the content when there is none. In text mode, each
 * word on a line of its own at the end.
 */
export function appendWordsToNotepadContent(
  content: string,
  words: readonly string[],
  chapter: string,
): string {
  if (words.length === 0) return content
  if (content.trim() === "") return createNotepadContent(words, chapter)
  const lines = content.replace(/\s+$/, "").split(/\r?\n/)
  if (!isChapterMode(content)) return [...lines, ...words].join("\n")

  const heading = lines.findIndex(
    (line) => line.trim().startsWith("#") && line.trim().slice(1).trim() === chapter,
  )
  if (heading === -1) return [...lines, `# ${chapter}`, ...words].join("\n")

  let end = heading + 1
  while (end < lines.length && !lines[end]!.trim().startsWith("#")) end++
  // After the chapter's last word, not after the blank lines that close it.
  while (end > heading + 1 && lines[end - 1]!.trim() === "") end--
  return [...lines.slice(0, end), ...words, ...lines.slice(end)].join("\n")
}
