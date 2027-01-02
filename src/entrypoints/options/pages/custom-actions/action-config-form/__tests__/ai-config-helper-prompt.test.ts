import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { LAYOUT_FILTER_NAMES } from "@read-frog/layout-engine/contract"
import { compileLayout, renderLayoutHtml } from "@read-frog/layout-engine/core"
import { lintLayout } from "@read-frog/layout-engine/editor"
import { DEFAULT_LAYOUT } from "@read-frog/layout-engine/presets"
import { describe, expect, it } from "vitest"
import { CUSTOM_ACTION_FUNCTIONS } from "@/utils/layout-host/functions"
import { buildCustomActionLayoutScope, CUSTOM_ACTION_LAYOUT_HOST } from "@/utils/layout-host/host"
import {
  buildAiConfigHelperPrompt,
  EXAMPLE_FUNCTIONS_LAYOUT,
  EXAMPLE_LAYOUT,
  EXAMPLE_OUTPUT_FIELDS,
} from "../ai-config-helper-prompt"

const EXAMPLE_SCHEMA = EXAMPLE_OUTPUT_FIELDS.map((field) => ({ ...field, id: field.name }))

function renderExample(value: Record<string, unknown> | null, status: "streaming" | "done") {
  const compiled = compileLayout(EXAMPLE_LAYOUT)
  if (!compiled.ok) throw compiled.error
  return renderLayoutHtml(
    compiled.compiled,
    buildCustomActionLayoutScope({
      outputSchema: EXAMPLE_SCHEMA,
      value,
      selection: "The plane will take off soon.",
      targetCode: "en",
      status,
    }),
  )
}

function createAction(overrides: Partial<SelectionToolbarCustomAction> = {}) {
  return {
    id: "action-1",
    name: "Phrase finder",
    enabled: true,
    icon: "tabler:search",
    providerId: "openai-default",
    systemPrompt: "Find phrases.\n```\nkeep this fence\n```",
    prompt: "Selection: {{selection}}",
    outputSchema: [
      { id: "field-1", name: "Phrases", type: "string", description: "A JSON array." },
      { id: "field-2", name: "Score", type: "number", description: "" },
    ],
    layout: "<p>{{ Phrases }}</p>",
    ...overrides,
  } satisfies SelectionToolbarCustomAction
}

describe("the layout example in the AI config helper prompt", () => {
  it("lints clean against the custom action host", () => {
    expect(lintLayout(EXAMPLE_LAYOUT, CUSTOM_ACTION_LAYOUT_HOST, EXAMPLE_SCHEMA)).toEqual([])
  })

  it("marks the quoted phrases, lists them, and shows the translation", () => {
    const html = renderExample(
      {
        Phrases: '[{"text":"take off","meaning":"to leave the ground"}]',
        Translation: "L'avion va bientôt décoller.",
      },
      "done",
    )

    expect(html).toContain(
      'The plane will <span class="phrase" data-tip="to leave the ground">take off</span> soon.',
    )
    expect(html).toContain("<li><b>take off</b> — to leave the ground</li>")
    expect(html).toContain("L&#39;avion va bientôt décoller.")
  })

  it("renders mid-stream: complete phrases only, and a placeholder for the translation", () => {
    const html = renderExample(
      { Phrases: '[{"text":"take off","meaning":"to leave the ground"},{"text":"so' },
      "streaming",
    )

    expect(html.match(/<li>/g)).toHaveLength(1)
    expect(html).toContain('<p class="translation">…</p>')
  })

  it("renders the bare selection before anything arrives", () => {
    const html = renderExample(null, "streaming")

    expect(html).toContain(
      '<p class="source" data-rf-key="source">The plane will take off soon.</p>',
    )
    expect(html).not.toContain("<ul")
  })
})

describe("the functions example in the AI config helper prompt", () => {
  const schema = [{ id: "words", name: "Words", type: "string" as const, description: "" }]
  const value = { Words: '[{"word":"ephemeral","meaning":"short-lived"},{"word":"plane"}]' }

  function render(found: unknown) {
    const compiled = compileLayout(EXAMPLE_FUNCTIONS_LAYOUT)
    if (!compiled.ok) throw compiled.error
    const asked: Array<{ name: string; args: unknown }> = []
    const html = renderLayoutHtml(
      compiled.compiled,
      buildCustomActionLayoutScope({
        outputSchema: schema,
        value,
        selection: "",
        targetCode: "en",
        status: "done",
      }),
      {
        calls: {
          query: (name, args) => {
            asked.push({ name, args })
            return found
          },
          mutation: (name, args) => {
            asked.push({ name, args })
            return `id-${asked.length}`
          },
        },
      },
    )
    return { html, asked }
  }

  it("lints clean against the custom action host", () => {
    expect(lintLayout(EXAMPLE_FUNCTIONS_LAYOUT, CUSTOM_ACTION_LAYOUT_HOST, schema)).toEqual([])
  })

  it("looks all the words up at once, and gives each row a trigger for its own note", () => {
    const { html, asked } = render(undefined)

    expect(asked).toEqual([
      {
        name: "notebase.find",
        args: {
          notebase: "NOTEBASE_ID",
          column: "WORD_COLUMN_ID",
          values: ["ephemeral", "plane"],
          show: "MEANING_COLUMN_ID",
        },
      },
      {
        name: "notebase.add",
        args: {
          notebase: "NOTEBASE_ID",
          WORD_COLUMN_ID: "ephemeral",
          MEANING_COLUMN_ID: "short-lived",
        },
      },
      { name: "notebase.add", args: { notebase: "NOTEBASE_ID", WORD_COLUMN_ID: "plane" } },
    ])
    expect(html).toContain('data-call="id-2" data-call-group="words"')
    expect(html).toContain('data-call="id-3" data-call-group="words"')
    expect(html).toContain('data-call-all="words"')
    expect(html).not.toContain("saved before")
  })

  // The mark comes after the card looks finished. It goes into its row's one
  // line, before the button: it adds no line and moves nothing I may press.
  it("marks the word that was saved before, in the row that is there without the mark", () => {
    const { html } = render([{ value: "plane", show: "an aircraft" }])
    const mark = '<small dir="ltr">saved before: an aircraft</small>'

    expect(html.match(/saved before/g)).toHaveLength(1)
    expect(html).toContain(`<b dir="auto">plane</b><span dir="ltr"></span>${mark}\n  <button`)
    expect(html.replace(mark, "")).toBe(render(undefined).html)
    expect(EXAMPLE_FUNCTIONS_LAYOUT).toContain(
      ".row>b,.row>span,.row>small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    )
    expect(EXAMPLE_FUNCTIONS_LAYOUT).toContain(".row>b{flex:none;max-width:45%}")
  })
})

describe("buildAiConfigHelperPrompt", () => {
  const input = {
    notebases: null,
    otherActionNames: ["Explain", "Summarize"],
    uiLocale: "zh-CN",
    targetCode: "zh-Hans",
  } as const

  it("asks the assistant to find out the user's intent before designing anything", () => {
    const prompt = buildAiConfigHelperPrompt({ ...input, action: createAction() })

    expect(prompt).toContain("**Ask first.**")
    expect(prompt).toContain('change the action I have open** ("Phrase finder"')
    expect(prompt).toContain("**create a new action**")
    expect(prompt).toContain("Talk to me in Simplified Mandarin Chinese")
  })

  it("carries the open action's settings, keeping its own fences intact", () => {
    const prompt = buildAiConfigHelperPrompt({ ...input, action: createAction() })

    expect(prompt).toContain("**Name:** `Phrase finder`")
    expect(prompt).toContain("**Icon:** `tabler:search`")
    expect(prompt).toContain("````text\nFind phrases.\n```\nkeep this fence\n```\n````")
    expect(prompt).toContain("```text\nSelection: {{selection}}\n```")
    expect(prompt).toContain(
      "1. Name: `Phrases` · Type: `string` · Description:\n```text\nA JSON array.\n```",
    )
    expect(prompt).toContain("2. Name: `Score` · Type: `number` · Description: (no description)")
    expect(prompt).toContain("```html\n<p>{{ Phrases }}</p>\n```")
    expect(prompt).toContain("named `Explain`, `Summarize`")
  })

  it("shows the default field list for an action without a layout of its own", () => {
    const prompt = buildAiConfigHelperPrompt({
      ...input,
      action: createAction({ layout: undefined, systemPrompt: "", prompt: " " }),
    })

    expect(prompt).toContain(
      `**Layout** (the default field list):\n\`\`\`html\n${DEFAULT_LAYOUT.trimEnd()}\n\`\`\``,
    )
    expect(prompt).toContain("**System prompt:**\n(empty)")
    expect(prompt).toContain("**Prompt:**\n(empty)")
  })

  it("names the Notebase-mapped fields without revealing the connected account", () => {
    const prompt = buildAiConfigHelperPrompt({
      ...input,
      action: createAction({
        notebaseConnection: {
          notebaseId: "notebase-1",
          notebaseNameSnapshot: "Vocabulary",
          connectedAccount: { id: "user-1", name: "Reader", email: "reader@example.com" },
          mappings: [
            {
              id: "mapping-1",
              localFieldId: "field-2",
              notebaseColumnId: "column-1",
              notebaseColumnNameSnapshot: "Score",
            },
          ],
        },
      }),
    })

    expect(prompt).toContain("saves results to a Notebase, from these fields: `Score`")
    expect(prompt).not.toContain("reader@example.com")
    expect(prompt).not.toContain("user-1")
  })

  it("names the editor's tabs as the editor has them", () => {
    const prompt = buildAiConfigHelperPrompt({ ...input, action: createAction() })

    expect(prompt).toContain("two tabs: Config (every setting below, in this order) and Save to.")
    expect(prompt).toContain("### Save to tab")
    expect(prompt).not.toMatch(/Notebase tab|and Notebase\./)
  })

  it("maps the English labels it uses to the interface's, except in English", () => {
    const action = createAction()
    const localized = buildAiConfigHelperPrompt({ ...input, action })
    const english = buildAiConfigHelperPrompt({ ...input, uiLocale: "en", action })

    // The i18n mock returns the key, tagged with the locale for translateIn.
    expect(localized).toContain(
      "- options.selectionToolbar.customActions.form.name@en → options.selectionToolbar.customActions.form.name",
    )
    expect(english).not.toContain("the editor shows these labels")
    expect(english).toContain("Talk to me in English")
  })

  it("names what to click as the editor shows it", () => {
    const action = createAction()
    const localized = buildAiConfigHelperPrompt({ ...input, action })
    const english = buildAiConfigHelperPrompt({ ...input, uiLocale: "en", action })
    const key = "options.selectionToolbar.customActions.form.addField"

    expect(localized).toContain(`In the editor, "${key}" (${key}@en) adds a field`)
    expect(english).toContain(`In the editor, "${key}@en" adds a field`)
  })

  it("lists the filters that do something in a custom action, and none of the others", () => {
    // No media is drawn in a custom action's layout, and no typed answer taken.
    const unused = ["media", "strip_media_refs", "type_answer", "type_compare"]
    const prompt = buildAiConfigHelperPrompt({ ...input, action: createAction() })
    const filters = /^- Filters: (.*)\.$/m.exec(prompt)?.[1]?.split(", ")

    expect(filters).toEqual(
      LAYOUT_FILTER_NAMES.filter((name) => !unused.includes(name)).map((name) => `\`${name}\``),
    )
    expect(filters).toEqual(expect.arrayContaining(["`math`", "`annotate`", "`newline_to_br`"]))
  })

  it("asks for room to be kept for what a read brings, and for a checkbox to name its group", () => {
    const prompt = buildAiConfigHelperPrompt({ ...input, action: createAction() })

    expect(prompt).toContain("keep room for it")
    expect(prompt).toContain("never move or wrap a button")
    expect(prompt).toContain('<input data-call-pick="{{ save }}" data-call-group="name">')
  })

  it("lists every function a layout can call, written as its declaration has it", () => {
    const prompt = buildAiConfigHelperPrompt({ ...input, action: createAction() })
    const listed = [...prompt.matchAll(/^- `"([\w.]+)" \| (call|action): ([^`]*)`: \S/gm)].map(
      ([, name, filter, args]) => ({ name, filter, args }),
    )

    expect(listed.map(({ name }) => name)).toEqual(Object.keys(CUSTOM_ACTION_FUNCTIONS))
    expect(listed).toContainEqual({
      name: "notebase.find",
      filter: "call",
      args: "notebase, values, column?, show?",
    })
    expect(listed).toContainEqual({
      name: "action.save",
      filter: "action",
      args: "action, to?, …fields",
    })
    expect(listed).toContainEqual({ name: "maimemo.add", filter: "action", args: "notepad, word" })
  })

  it("gives my Notebases and their columns by id", () => {
    const prompt = buildAiConfigHelperPrompt({
      ...input,
      action: createAction(),
      notebases: [
        {
          id: "nb-1",
          name: "Vocabulary",
          columns: [
            { id: "col-1", name: "Word", type: "string" },
            { id: "col-2", name: "Seen", type: "number" },
          ],
        },
        { id: "nb-2", name: "Empty", columns: [] },
      ],
    })

    expect(prompt).toContain(
      "- `nb-1`: Vocabulary\n  - `col-1`: Word (string)\n  - `col-2`: Seen (number)\n- `nb-2`: Empty",
    )
    expect(prompt).toContain("Write these ids exactly; never invent one.")
  })

  it("sends me to the editor's menu when it has no Notebase ids to write", () => {
    const menu = "options.selectionToolbar.customActions.form.layout.calls.menu"
    const signedOut = buildAiConfigHelperPrompt({ ...input, action: createAction() })
    const none = buildAiConfigHelperPrompt({ ...input, action: createAction(), notebases: [] })

    expect(signedOut).toContain("You don't have the ids of my Notebases (I'm not signed in")
    expect(signedOut).toContain(`add that part with "${menu}" (${menu}@en) in the layout editor`)
    expect(none).toContain("You don't have the ids of my Notebases (I have none yet)")
    expect(none).not.toContain("Write these ids exactly")
  })

  it("names the target language the {{targetLanguage}} token fills in", () => {
    const prompt = buildAiConfigHelperPrompt({ ...input, action: createAction() })

    expect(prompt).toContain(
      '`{{targetLanguage}}`: options.selectionToolbar.customActions.form.tokens.targetLanguage@en (currently "Simplified Mandarin Chinese")',
    )
  })
})
