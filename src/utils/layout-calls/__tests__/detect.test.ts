import { analyzeLayout } from "@read-frog/layout-engine/editor"
import { describe, expect, it } from "vitest"
import {
  EXAMPLE_FUNCTIONS_LAYOUT,
  EXAMPLE_LAYOUT,
} from "@/entrypoints/options/pages/custom-actions/action-config-form/ai-config-helper-prompt"
import { CUSTOM_ACTION_TEMPLATES } from "@/utils/constants/custom-action-templates"
import { layoutUsesCalls } from "../detect"

// Each answer is checked against the engine's own analysis, which parses the
// layout.

const FIND = `"notebase.find" | call: notebase: "nb", values: words`
const SAVE = `"notebase.add" | action: notebase: "nb", "Example | call": item.example`

describe("layoutUsesCalls", () => {
  it.each([
    ["an assign", `{% assign found = ${FIND} %}`],
    ["an output", `<button data-call="{{ ${SAVE} }}"></button>`],
    ["an if", `{% if ${FIND} %}<b>known</b>{% endif %}`],
    ["an elsif", `{% if words %}{% elsif ${FIND} %}<b>known</b>{% endif %}`],
    ["an unless", `{% unless ${FIND} %}<b>new</b>{% endunless %}`],
    ["a case", `{% case ${FIND} %}{% when "B2" %}<b>B2</b>{% endcase %}`],
    ["a line of a liquid tag", `{% liquid\n  assign n = 1\n  assign found = ${FIND}\n%}`],
    ["trimmed tags and outputs", `{%- assign n = 1 -%}{{- ${SAVE} -}}`],
    ["a call with no space around it", `{{"notebase.find"|call:notebase:"nb"}}`],
    ["a call after other filters", `{{ name | downcase | call: notebase: "nb" }}`],
    ["an assign with a no-break space after it", `{% assign\u00a0found = ${FIND} %}`],
    ["an assign with a full-width space after it", `{% assign\u3000found = ${FIND} %}`],
    ["a call with a no-break space after it", `{{ name | call\u00a0: notebase: "nb" }}`],
    ["an output whose strings hold delimiters", `{{ "}}{% raw %}" | call: notebase: '%}' }}`],
    ["an output whose string holds an escaped quote", `{{ "a\\"b" | call: notebase: "nb" }}`],
    [
      "what follows a comment, a raw block and a style",
      `<style>.a{color:red}</style>{% comment %}{{ x }}{% endcomment %}{% raw %}{{ " {% endraw %}{{ ${SAVE} }}`,
    ],
  ])("finds a call in %s", (_name, layout) => {
    expect(analyzeLayout(layout).calls).not.toEqual([])
    expect(layoutUsesCalls(layout)).toBe(true)
  })

  it.each([
    ["text", `<p>Press | call: or | action: to save</p>`],
    ["a string", `{{ "a | call: b" | append: '| action: c' }}`],
    ["a string in a tag", `{% assign hint = "| call: it" %}{% if hint == '| action' %}{% endif %}`],
    ["a name", `{{ call }}{{ action.call }}{{ item["| call"] }}{{ ["| action: x"] }}`],
    ["a comment", `{% comment %}{% assign a = ${FIND} %}{{ ${SAVE} }}{% endcomment %}`],
    ["an inline comment", `{% # assign found = ${FIND} %}`],
    ["a comment in a liquid tag", `{% liquid\n  comment\n  assign a = ${FIND}\n  endcomment\n%}`],
    ["a raw block", `{%- raw -%}{% assign a = ${FIND} %}{{ ${SAVE} }}{%- endraw -%}`],
    ["a style", `<style>.a::before{content:"{{ ${SAVE} }}"}</style>`],
    ["a tag that takes no filters", `{% for word in words | call: a: 1 %}{{ word }}{% endfor %}`],
  ])("takes the words in %s for no call", (_name, layout) => {
    const { calls, parseError } = analyzeLayout(layout)
    expect(parseError).toBeUndefined()
    expect(calls).toEqual([])
    expect(layoutUsesCalls(layout)).toBe(false)
  })

  it("says of the layouts the extension makes what the engine says", () => {
    const layouts = [
      ["example", EXAMPLE_LAYOUT],
      ["example with functions", EXAMPLE_FUNCTIONS_LAYOUT],
      ...CUSTOM_ACTION_TEMPLATES.map(({ id, createAction }) => [id, createAction("p").layout!]),
    ] as const
    const using = (uses: (layout: string) => boolean) =>
      layouts.filter(([, layout]) => uses(layout)).map(([name]) => name)

    expect(using(layoutUsesCalls)).toEqual(["example with functions", "sentence-analysis-words"])
    expect(using((layout) => analyzeLayout(layout).calls.length > 0)).toEqual(
      using(layoutUsesCalls),
    )
  })

  // As one is while it is typed.
  it.each([
    [
      "with a call cut off",
      `<p>{{ word }}</p>{% assign found = "notebase.find" | call: noteb`,
      true,
    ],
    ["with a call, and an if left open", `{% if word %}{{ ${SAVE} }}`, true],
    ["with no call", `{% if word %}<p>{{ word | }}</p>`, false],
    ["with no call, and text that looks like one", `{% if word %}<p>| call: me</p>`, false],
  ])("reads a layout that does not parse, %s", (_name, layout, uses) => {
    expect(analyzeLayout(layout).parseError).toBeDefined()
    expect(layoutUsesCalls(layout)).toBe(uses)
  })
})
