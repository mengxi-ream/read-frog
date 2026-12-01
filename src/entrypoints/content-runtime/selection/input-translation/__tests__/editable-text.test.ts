// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest"
import { readEditableText } from "../editable-text"

function editor(html: string) {
  document.body.innerHTML = html
  return document.body.firstElementChild!
}

const PRE_WRAP = `contenteditable="true" style="white-space: pre-wrap"`
const slateLine = (inner: string) =>
  `<div data-slate-node="element"><span data-slate-node="text"><span data-slate-leaf="true">${inner}</span></span></div>`
const draftBlock = (inner: string) =>
  `<div data-block="true"><div class="public-DraftStyleDefault-block"><span>${inner}</span></div></div>`

afterEach(() => {
  document.body.replaceChildren()
})

describe("readEditableText", () => {
  // What each editor renders for "Primeiro." / one blank line / "Segundo.", as
  // the real libraries and browsers build it. innerText reads that blank line
  // as five line breaks in the <p> editors and three in the <div> ones.
  it.each([
    [
      "ProseMirror (ChatGPT)",
      `<div ${PRE_WRAP} class="ProseMirror"><p>Primeiro.</p><p><br class="ProseMirror-trailingBreak"></p><p>Segundo.</p></div>`,
    ],
    [
      "Slate (Discord)",
      `<div ${PRE_WRAP} data-slate-editor="true">${[
        slateLine(`<span data-slate-string="true">Primeiro.</span>`),
        slateLine(`<span data-slate-zero-width="n" data-slate-length="0">﻿<br></span>`),
        slateLine(`<span data-slate-string="true">Segundo.</span>`),
      ].join("")}</div>`,
    ],
    [
      "Lexical",
      `<div ${PRE_WRAP} data-lexical-editor="true"><p dir="auto"><span data-lexical-text="true">Primeiro.</span></p><p dir="auto"><br></p><p dir="auto"><span data-lexical-text="true">Segundo.</span></p></div>`,
    ],
    [
      "Draft.js (X)",
      `<div ${PRE_WRAP} class="public-DraftEditor-content"><div data-contents="true">${[
        draftBlock(`<span data-text="true">Primeiro.</span>`),
        draftBlock(`<br data-text="true">`),
        draftBlock(`<span data-text="true">Segundo.</span>`),
      ].join("")}</div></div>`,
    ],
    [
      "a contenteditable typed into in Chrome",
      `<div contenteditable="true">Primeiro.<div><br></div><div>Segundo.</div></div>`,
    ],
    [
      "a contenteditable typed into in Firefox",
      `<div contenteditable="true"><div>Primeiro.</div><div><br></div><div>Segundo.</div></div>`,
    ],
    [
      "a contenteditable with Shift+Enter line breaks",
      `<div contenteditable="true">Primeiro.<br><br>Segundo.</div>`,
    ],
  ])("reads one blank line in %s as one blank line", (_, html) => {
    expect(readEditableText(editor(html))).toBe("Primeiro.\n\nSegundo.")
  })

  it("keeps a line break inside a paragraph, and the empty line one at its end opens", () => {
    const expected = "Primeiro\nparágrafo.\nSegundo\n\n\nTerceiro."
    // ProseMirror's hard break, before its own trailing break.
    expect(
      readEditableText(
        editor(
          `<div ${PRE_WRAP}><p>Primeiro<br>parágrafo.</p><p>Segundo<br><br class="ProseMirror-trailingBreak"></p><p><br class="ProseMirror-trailingBreak"></p><p>Terceiro.</p></div>`,
        ),
      ),
    ).toBe(expected)
    // Draft.js adds a line feed after a soft newline that ends its block.
    expect(
      readEditableText(
        editor(
          `<div ${PRE_WRAP}>${[
            draftBlock(`<span data-text="true">Primeiro\nparágrafo.</span>`),
            draftBlock(`<span data-text="true">Segundo\n\n</span>`),
            draftBlock(`<br data-text="true">`),
            draftBlock(`<span data-text="true">Terceiro.</span>`),
          ].join("")}</div>`,
        ),
      ),
    ).toBe(expected)
  })

  it("gives nested blocks one line each", () => {
    const element = editor(
      `<div contenteditable="true"><blockquote><p>Um</p><p>Dois</p></blockquote><ul><li><p>Três</p></li><li>Quatro</li></ul></div>`,
    )
    expect(readEditableText(element)).toBe("Um\nDois\nTrês\nQuatro")
  })

  it("skips text that is not shown, and Slate's zero-width spacers", () => {
    const element = editor(
      `<div ${PRE_WRAP}><p>Olá<span style="display: none">escondido</span> <span contenteditable="false">@sapo<span data-slate-zero-width="z">﻿</span></span></p><div hidden>oculto</div><p><span style="visibility: hidden">invisível</span>Tchau</p></div>`,
    )
    expect(readEditableText(element)).toBe("Olá @sapo\nTchau")
  })

  it("collapses white space where the page does, and keeps it where it is preserved", () => {
    // HTML loaded into a white-space: normal box, with the source's indentation.
    const loaded = editor(
      `<div contenteditable="true">\n  <div>Primeiro\n    parágrafo.</div>\n  <div><br></div>\n  <div>Segundo  parágrafo.</div>\n</div>`,
    )
    expect(readEditableText(loaded)).toBe("Primeiro parágrafo.\n\nSegundo parágrafo.")

    const typed = editor(`<div ${PRE_WRAP}><p>  dois  espaços</p></div>`)
    expect(readEditableText(typed)).toBe("  dois  espaços")
  })
})
