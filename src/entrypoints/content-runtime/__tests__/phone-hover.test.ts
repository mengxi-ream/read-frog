import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

// A phone has no pointer to rest on anything. What only shows under one is missing there, and
// nobody sees that on a computer.

const SOURCE_ROOT = path.resolve(import.meta.dirname, "../../..")
/** What web pages show: the content scripts' own UI, the side panel and the components of both. */
const PAGE_UI_FOLDERS = [
  "entrypoints/content-runtime",
  "entrypoints/sidepanel",
  "entrypoints/subtitles.content",
  "components",
]

const HIDES = /(?:^|\s)(?:opacity-0|hidden|invisible)(?=\s|$)/
const SHOWS_ON_HOVER =
  /(?:^|\s)\S*hover(?:\/[\w-]+)?:(?:opacity-(?!0(?:\s|$))\d+|visible|block|flex|inline|inline-flex|grid)(?=\s|$)/
const SHOWS_ON_TOUCH = /(?:^|\s)touch:/
const CLASS_LISTS = /"[^"\n]*"|'[^'\n]*'|`[^`]*`/g
const HOVER_HANDLERS = /\bon(?:Mouse|Pointer)(?:Enter|Over)=/

/** Files where that is fine, and what a phone has instead. */
const CLASS_EXCEPTIONS: Record<string, string> = {
  "components/ui/selection-popover/index.tsx":
    "the grip; the window is dragged by all of its header",
  "entrypoints/content-runtime/selection/selection-toolbar/close-button.tsx":
    "not rendered on a phone, whose ⋮ menu has the choices",
  "entrypoints/content-runtime/side/components/pdf-viewer-button/index.tsx":
    "the × on a button for the computer's own PDF viewer; the options page turns it off too",
  "entrypoints/subtitles.content/ui/subtitles-view.tsx":
    "the grip, which a phone doesn't show: the subtitles can't be moved there yet",
  "components/ui/base-ui/slider.tsx":
    "a preview of the value under the pointer; the value itself always shows",
}

const HANDLER_EXCEPTIONS: Record<string, string> = {
  "entrypoints/content-runtime/side/components/floating-button/index.tsx":
    "a tap pulls the column out",
  "entrypoints/content-runtime/selection/annotation/toolbar-slot.tsx":
    "the ⋮ menu has annotation mode",
  "entrypoints/content-runtime/selection/selection-toolbar/index.tsx":
    "keeps the annotation slot open, which a phone never opens",
  "entrypoints/content-runtime/selection/difficult-words/index.tsx":
    "the ✓ over a word; a tap opens the word's card, which has the same button",
  "entrypoints/content-runtime/selection/difficult-words/known-check.tsx":
    "the same ✓ for a word in a frame",
  "entrypoints/content-runtime/side/image-translation/ui/picture-bars.tsx":
    "keeps a picture's bar out, as it always is on a phone",
  "entrypoints/subtitles.content/ui/no-subtitles-prompt.tsx": "tells a finger from a pointer",
  "entrypoints/subtitles.content/ui/subtitles-view.tsx": "pauses the video under the pointer",
  "components/layout-host/card-speak-language-menu.tsx":
    "a phone has no menu on a card's speaker: a tap reads, and the toolbar chooses the language",
  "components/ui/base-ui/slider.tsx": "a preview of the value under the pointer",
  "components/ui/base-ui/fluid-card.tsx": "only a highlight",
  "components/ui/base-ui/color-picker.tsx": "only a highlight",
}

function readPageUi(): Array<{ file: string; source: string }> {
  return PAGE_UI_FOLDERS.flatMap((folder) =>
    readdirSync(path.join(SOURCE_ROOT, folder), { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".tsx") && !name.includes("__tests__"))
      .map((name) => {
        const file = `${folder}/${name}`
        return { file, source: readFileSync(path.join(SOURCE_ROOT, file), "utf8") }
      }),
  )
}

function getHoverOnlyClassLists(source: string): string[] {
  return (source.match(CLASS_LISTS) ?? [])
    // A template can hold more strings, each a class list of its own.
    .map((literal) => literal.replace(/["'`{}]/g, " ").trim())
    .filter(
      (classes) =>
        HIDES.test(classes) && SHOWS_ON_HOVER.test(classes) && !SHOWS_ON_TOUCH.test(classes),
    )
}

describe("web page UI without a pointer", () => {
  const files = readPageUi()

  it("tells what only shows on hover from what a phone shows too", () => {
    expect(getHoverOnlyClassLists(`"p-1 opacity-0 group-hover/row:opacity-100"`)).toHaveLength(1)
    expect(
      getHoverOnlyClassLists("`x ${open ? 'block' : 'hidden group-hover:block'}`"),
    ).toHaveLength(1)
    expect(
      getHoverOnlyClassLists(`"opacity-0 group-hover:opacity-100 touch:opacity-100"`),
    ).toHaveLength(0)
    expect(getHoverOnlyClassLists(`"opacity-60 hover:opacity-100"`)).toHaveLength(0)
  })

  it("shows on a phone what a pointer has to rest on to show: `touch:` classes, or an exception here", () => {
    const missing = files
      .filter(({ file }) => !(file in CLASS_EXCEPTIONS))
      .flatMap(({ file, source }) =>
        getHoverOnlyClassLists(source).map((classes) => `${file}: ${classes}`),
      )
    expect(missing).toEqual([])
  })

  it("says what a phone does instead of each pointer-over handler", () => {
    const unexplained = files
      .filter(({ file, source }) => HOVER_HANDLERS.test(source) && !(file in HANDLER_EXCEPTIONS))
      .map(({ file }) => file)
    expect(unexplained).toEqual([])
  })

  it("keeps no exception for a file that needs none", () => {
    const sources = new Map(files.map(({ file, source }) => [file, source]))
    const stale = [
      ...Object.keys(CLASS_EXCEPTIONS).filter(
        (file) => getHoverOnlyClassLists(sources.get(file) ?? "").length === 0,
      ),
      ...Object.keys(HANDLER_EXCEPTIONS).filter(
        (file) => !HOVER_HANDLERS.test(sources.get(file) ?? ""),
      ),
    ]
    expect(stale).toEqual([])
  })
})
