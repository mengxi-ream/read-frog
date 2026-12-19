import type { NoteOriginInput } from "@read-frog/definitions"

// What Read Frog writes into Anki: field names it can take, the note type it
// makes, and field values as Anki's HTML.

/**
 * Field names Anki accepts, in the same order: Anki refuses a name with
 * `:`, `{`, `}` or `"`, one starting with `#`, `^` or `/`, and two names that
 * differ only in case. A name that would be empty becomes "Field".
 */
export function sanitizeAnkiFieldNames(names: readonly string[]): string[] {
  const taken = new Set<string>()
  return names.map((name) => {
    const base =
      name
        .replaceAll(/[:{}"]/g, " ")
        .replace(/^[\s#^/]+/, "")
        .replaceAll(/\s+/g, " ")
        .trim() || "Field"
    let candidate = base
    for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${base} ${n}`
    taken.add(candidate.toLowerCase())
    return candidate
  })
}

export function escapeAnkiHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

/** Plain text as a field value: escaped, its line breaks as `<br>`. */
export function textToAnkiHtml(text: string): string {
  return escapeAnkiHtml(text).replaceAll(/\r\n|\r|\n/g, "<br>")
}

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value)
    return protocol === "http:" || protocol === "https:"
  } catch {
    return false
  }
}

/**
 * Where the note came from, as a field value: its title linked to its page,
 * but only an http(s) page. Empty when the origin says neither (a book).
 */
export function originToAnkiHtml(origin: NoteOriginInput | null | undefined): string {
  if (!origin) return ""
  const url = "url" in origin ? origin.url : undefined
  const title = "title" in origin ? origin.title?.trim() : undefined
  if (url && isHttpUrl(url)) {
    return `<a href="${escapeAnkiHtml(url)}">${textToAnkiHtml(title || url)}</a>`
  }
  return title ? textToAnkiHtml(title) : ""
}

// Anki's own field syntax: `{{Name}}` and `{{#Name}}…{{/Name}}`, which shows
// what is between only when the field is not empty.
function fieldRef(name: string): string {
  return `{{${name}}}`
}

export interface AnkiCardTemplate {
  Name: string
  Front: string
  Back: string
}

const CARD_CSS = `.card {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 18px;
  line-height: 1.5;
  color: #1f2328;
  background: #ffffff;
  text-align: left;
  padding: 0 12px;
}
.card.nightMode { color: #e6e6e6; background: #1e1e1e; }
.rf-front { font-size: 28px; font-weight: 600; text-align: center; margin: 24px 0; }
.rf-field { margin: 12px 0; }
.rf-label { font-size: 12px; color: #8b8f94; margin-bottom: 2px; }
.rf-value a { color: #2f6fed; }
hr#answer { border: none; border-top: 1px solid #d0d7de; margin: 16px 0; }
`

/**
 * The note type Read Frog makes: the first field on the front, each other
 * field on the back under its name, left out when it is empty. The reader can
 * restyle it in Anki.
 */
export function buildDefaultAnkiCardTemplate(fields: readonly string[]): {
  cardTemplates: AnkiCardTemplate[]
  css: string
} {
  const [first = "Front", ...rest] = fields
  const front = `<div class="rf-front">${fieldRef(first)}</div>`
  const back = [
    "{{FrontSide}}",
    '<hr id="answer">',
    ...rest.map(
      (name) =>
        `{{#${name}}}<div class="rf-field"><div class="rf-label">${escapeAnkiHtml(name)}</div><div class="rf-value">${fieldRef(name)}</div></div>{{/${name}}}`,
    ),
  ].join("\n")
  return { cardTemplates: [{ Name: "Read Frog", Front: front, Back: back }], css: CARD_CSS }
}
