// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { readMarkedText, readPageHighlights } from "../page-highlights"
import { AnnotationRegistry } from "../registry"
import { getBlockText } from "../text-offsets"

/** Annotates the first `word` of `block`, with the meaning shown under it once it came. */
function annotate(registry: AnnotationRegistry, block: Element, word: string, gloss?: string) {
  const start = getBlockText(block).indexOf(word)
  registry.add({
    id: `id-${word}`,
    block,
    start,
    end: start + word.length,
    surface: word,
    sourceId: "manual",
    status: gloss ? "ready" : "loading",
    gloss: gloss ?? null,
    glossFits: true,
    createdAt: 0,
  })
}

function byId(id: string) {
  return document.getElementById(id)!
}

afterEach(() => {
  document.body.innerHTML = ""
})

describe("readMarkedText", () => {
  it("gives the space at the edge of a mark to the sentence", () => {
    document.body.innerHTML = `<p id="court">The case was old. Suits were dropped.</p>`
    const text = getBlockText(byId("court"))
    const read = (marked: string) => {
      const start = text.indexOf(marked)
      return readMarkedText(byId("court"), start, start + marked.length)
    }
    expect(read("case ")).toMatchObject({
      text: "case",
      sentence: { before: "The ", after: " was old." },
    })
    expect(read(" Suits")).toMatchObject({
      text: "Suits",
      sentence: { before: "", after: " were dropped." },
    })
  })
})

describe("readPageHighlights", () => {
  it("gives each annotation in the order it was made, its meaning once shown, and its sentence", () => {
    document.body.innerHTML = `
      <article lang="fr">
        <p id="quai">Le train de nuit repart. Sur le quai, on se bouscule avec <em>aplomb</em>.</p>
        <p id="gare">La gare
          grouille de monde. Personne ne dort.</p>
      </article>`
    const registry = new AnnotationRegistry()
    annotate(registry, byId("gare"), "grouille", "teems")
    annotate(registry, byId("quai"), "aplomb")

    expect(readPageHighlights(registry)).toEqual([
      {
        id: "id-grouille",
        text: "grouille",
        shown: "teems",
        sentence: "La gare grouille de monde.",
      },
      {
        id: "id-aplomb",
        text: "aplomb",
        sentence: "Sur le quai, on se bouscule avec aplomb.",
      },
    ])
  })

  it("keeps up to 160 characters of a long sentence a side, and half that in Japanese", () => {
    document.body.innerHTML = `
      <p id="long">${"Il était une fois ".repeat(20)}un aplomb${" et puis encore".repeat(20)}.</p>
      <p id="ja" lang="ja">${"前".repeat(100)}躊躇${"後".repeat(100)}。次の文。</p>`
    const registry = new AnnotationRegistry()
    annotate(registry, byId("long"), "aplomb")
    annotate(registry, byId("ja"), "躊躇")

    const [long, ja] = readPageHighlights(registry)
    const [before, after] = long!.sentence.split("aplomb")
    expect(before).toMatch(/^….* un $/)
    expect(before!.length).toBeLessThanOrEqual(161)
    expect(before!.length).toBeGreaterThan(140)
    expect(after).toMatch(/^ et puis .*…$/)
    expect(after!.length).toBeLessThanOrEqual(161)
    expect(ja!.sentence).toBe(`…${"前".repeat(80)}躊躇${"後".repeat(80)}…`)
  })

  it("has nothing to give with nothing annotated", () => {
    expect(readPageHighlights(new AnnotationRegistry())).toEqual([])
  })
})
