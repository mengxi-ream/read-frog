import { describe, expect, it } from "vitest"
import { analyzeLayoutCallUsage, replaceLayoutIds } from "../usage"

const NB = "0197c2a4-51d3-7b60-9e1f-3a6c8d2e4f10"
const WORD = "0197c2a4-6a02-7c11-8b3d-5e9f1a7b2c34"
const MEANING = "0197c2a4-6a02-7c12-a4c5-7d8e9f0a1b2c"

const SOURCE = `{% assign me = "vocab.profile" | call: lang: "en" %}
{% assign found = "notebase.find" | call: notebase: "${NB}", column: "${WORD}", values: words, show: "${MEANING}" %}
{% for item in items %}
{% assign save = "notebase.add" | action: notebase: "${NB}", ${WORD}: item.word, "${MEANING}": item.meaning %}
<button data-call="{{ save }}"></button>
{% endfor %}
{{ "action.save" | action: action: "default-dictionary", to: "anki", default-dictionary-term: w }}
{{ "anki.add" | action: deck: "English", type: "Basic", Front: w }}
{{ "maimemo.add" | action: notepad: "np-1", word: w }}`

describe("analyzeLayoutCallUsage", () => {
  it("lists what the layout reads and where it saves, once each", () => {
    const again = `${SOURCE}{{ "maimemo.add" | action: notepad: "np-1", word: other }}`
    expect(analyzeLayoutCallUsage(again).uses).toEqual([
      { fn: "vocab.profile", lang: "en" },
      { fn: "notebase.find", notebase: NB, column: WORD, show: MEANING },
      { fn: "notebase.add", notebase: NB },
      { fn: "action.save", action: "default-dictionary", to: "anki" },
      { fn: "anki.add", deck: "English", type: "Basic" },
      { fn: "maimemo.add", notepad: "np-1" },
    ])
  })

  it("finds every place a Notebase's id or a column's is spelled, without its quotes", () => {
    const { ids } = analyzeLayoutCallUsage(SOURCE)
    expect(ids.map(({ from, to, ...ref }) => ({ ...ref, text: SOURCE.slice(from, to) }))).toEqual([
      { id: NB, role: "notebase", notebaseId: null, text: NB },
      { id: WORD, role: "find", notebaseId: NB, text: WORD },
      { id: MEANING, role: "show", notebaseId: NB, text: MEANING },
      { id: NB, role: "notebase", notebaseId: null, text: NB },
      { id: WORD, role: "field", notebaseId: NB, valueText: "item.word", text: WORD },
      { id: MEANING, role: "field", notebaseId: NB, valueText: "item.meaning", text: MEANING },
    ])
  })

  it("leaves null what the layout computes, and out what does nothing", () => {
    const source = `{{ "notebase.find" | call: notebase: where, values: words }}{{ "notebase.add" | call: notebase: "n" }}{{ "notebase.erase" | action: notebase: "n" }}`
    expect(analyzeLayoutCallUsage(source)).toEqual({
      uses: [{ fn: "notebase.find", notebase: null, column: null, show: null }],
      ids: [],
      computed: [],
    })
  })

  // Such a call runs all the same: the list must not pass over it in silence.
  it("says that the layout reads or saves by a function name it computes", () => {
    const read = `{{ name | call }}{{ other | call: lang: "en" }}`
    const save = `{% assign fn = "notebase." | append: "add" %}{% assign save = fn | action: notebase: "n" %}`

    expect(analyzeLayoutCallUsage(read)).toEqual({ uses: [], ids: [], computed: ["query"] })
    expect(analyzeLayoutCallUsage(save).computed).toEqual(["mutation"])
    expect(analyzeLayoutCallUsage(`${SOURCE}${save}${read}`).computed).toEqual([
      "mutation",
      "query",
    ])
  })

  it("lists a call a condition makes, or a line of a liquid block", () => {
    const source = `{% if "vocab.profile" | call: lang: "en" %}x{% endif %}
{% liquid
  assign found = "notebase.find" | call: notebase: "${NB}", values: words
%}`
    expect(analyzeLayoutCallUsage(source).uses).toEqual([
      { fn: "vocab.profile", lang: "en" },
      { fn: "notebase.find", notebase: NB, column: null, show: null },
    ])
  })

  it("has nothing for a layout without calls, or one that does not parse", () => {
    const nothing = { uses: [], ids: [], computed: [] }
    expect(analyzeLayoutCallUsage("{{ term }}")).toEqual(nothing)
    expect(analyzeLayoutCallUsage(`{% if %}{{ "vocab.profile" | call: lang: "en" }}`)).toEqual(
      nothing,
    )
  })
})

describe("replaceLayoutIds", () => {
  it("swaps the ids it is given for others, wherever they are spelled", () => {
    const { ids } = analyzeLayoutCallUsage(SOURCE)
    const next = replaceLayoutIds(
      SOURCE,
      ids,
      new Map([
        [NB, "my-notebase"],
        [WORD, "my-word"],
      ]),
    )
    expect(next).not.toContain(NB)
    expect(next).not.toContain(WORD)
    expect(next).toContain(
      `notebase: "my-notebase", column: "my-word", values: words, show: "${MEANING}"`,
    )
    expect(next).toContain(
      `notebase: "my-notebase", my-word: item.word, "${MEANING}": item.meaning`,
    )
    expect(analyzeLayoutCallUsage(next).uses[2]).toEqual({
      fn: "notebase.add",
      notebase: "my-notebase",
    })
  })
})
