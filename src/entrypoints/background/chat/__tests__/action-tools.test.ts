import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { ChatActionVersion } from "@/utils/chat/action-version"
import type { ChatToolOutput, ChatUIMessage } from "@/utils/chat/types"
import { DEFAULT_LAYOUT } from "@read-frog/layout-engine/presets"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { toActionDefinition } from "@/utils/chat/action-version"
import { withVersionSaved, withVersionUndone } from "@/utils/chat/action-version-save"
import { actionSubjectText } from "@/utils/chat/card"
import { CONFIG_SYNC_LOCKED_ITEM } from "@/utils/config-sync/locked"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { findSelectionToolbarAction } from "@/utils/custom-actions"
import { createLayoutSampleData } from "@/utils/layout-host/sample"
import { DEFAULT_BUILT_IN_AI_PROVIDER_ID } from "@/utils/providers/provider-registry"
import { BackgroundStreamError } from "../../background-stream"
import {
  createActionTools,
  DRAFT_ACTION_TOOL,
  MAX_VERSIONS_PER_TURN,
  READ_ACTIONS_TOOL,
} from "../action-tools"

type Part = ChatUIMessage["parts"][number]
type RunAction = NonNullable<Parameters<typeof createActionTools>[0]["runAction"]>

const DICTIONARY = BUILT_IN_DICTIONARY_ACTION_ID
const dictionary = findSelectionToolbarAction(DEFAULT_CONFIG.selectionToolbar, DICTIONARY)!
/** Gives it tokens to fill in, which it has none of in a test, where its texts are keys. */
const dictionaryChange = {
  edits: [
    { find: dictionary.prompt, replace: "{{selection}} in {{paragraphs}}" },
    { find: "", replace: "Look at {{paragraphs}} only." },
  ],
}

const explain: SelectionToolbarCustomAction = {
  id: "explain",
  name: "Explain",
  icon: "tabler:star",
  enabled: true,
  providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
  systemPrompt: "Explain the text in English.",
  prompt: "{{selection}} in {{paragraphs}}",
  outputSchema: [{ id: "a", name: "Explanation", type: "string", description: "What it means." }],
  layout: DEFAULT_LAYOUT,
}

/** The user's run of a card, which a follow-up conversation starts with. */
const ran = (actionId: string, name: string): ChatUIMessage => ({
  id: "u0",
  role: "user",
  parts: [
    { type: "data-page", data: { title: "Frogs", url: "https://example.com/frogs" } },
    { type: "data-selection", data: { text: "frog", paragraph: "A frog sat on a log." } },
    {
      type: "data-cardRun",
      data: { source: { kind: "action", actionId }, name, targetCode: "en" },
    },
  ],
})

/** A conversation, and the tools of its turn. A result is in it once the test puts it there. */
function setup(messages: ChatUIMessage[] = [ran("explain", "Explain")]) {
  const conversation = [...messages]
  const runAction = vi.fn<RunAction>(async () => ({
    output: { Explanation: "An animal." },
    thinking: { status: "complete", text: "" },
  }))
  const readPageText = vi.fn<() => Promise<string>>(async () => "All about frogs.")
  const newTurn = () => {
    const tools = new Map(
      createActionTools({ conversation: () => conversation, readPageText, runAction }).map(
        (tool) => [tool.name, tool],
      ),
    )
    return {
      read: async (action?: string) =>
        (await tools.get(READ_ACTIONS_TOOL)!.run(action ? { action } : {}, {})).text,
      draft: async (args: Record<string, unknown>, abortSignal?: AbortSignal) =>
        await tools.get(DRAFT_ACTION_TOOL)!.run({ asked: ["shorter"], ...args }, { abortSignal }),
    }
  }
  const keep = (output: ChatToolOutput) => {
    const part: Part = {
      type: "dynamic-tool",
      toolName: DRAFT_ACTION_TOOL,
      toolCallId: `call-${conversation.length}`,
      state: "output-available",
      input: {},
      output,
    }
    conversation.push({ id: `a${conversation.length}`, role: "assistant", parts: [part] })
  }
  return { ...newTurn(), newTurn, keep, conversation, runAction, readPageText }
}

const shorter = {
  action: "Explain",
  edits: [{ find: "in English", replace: "in one line of English" }],
}

const readSettings = async () => (await storage.getItem<Config>("local:config"))!
async function changeSettings(change: (config: Config) => Partial<Config> | void) {
  const config = structuredClone(await readSettings())
  await storage.setItem("local:config", { ...config, ...change(config) })
}
/** As the user's press on the version's card saves it. */
const save = async (version: ChatActionVersion) =>
  await changeSettings((config) => withVersionSaved(config, version, [version]))
const undo = async (version: ChatActionVersion) =>
  await changeSettings((config) => withVersionUndone(config, version))

beforeEach(async () => {
  fakeBrowser.reset()
  const config = structuredClone(DEFAULT_CONFIG)
  config.selectionToolbar.customActions = [explain]
  await storage.setItem("local:config", config)
})

describe("a version of an AI action", () => {
  it("is tried on the selected text in its paragraph, with the action's own AI, and changes no setting", async () => {
    const settings = await readSettings()
    const { draft, runAction } = setup()
    const { version, text, isError } = await draft(shorter)

    expect(isError).toBeUndefined()
    expect(runAction.mock.calls[0]![0]).toMatchObject({
      providerId: explain.providerId,
      instructions: expect.stringContaining("Explain the text in one line of English."),
      prompt: "frog in A frog sat on a log.",
      builtInAiReasoningUse: "explain",
    })
    expect(version).toMatchObject({
      action: {
        id: "explain",
        systemPrompt: "Explain the text in one line of English.",
        outputSchema: explain.outputSchema,
      },
      from: explain,
      providerId: explain.providerId,
      example: { selection: "frog", answer: { Explanation: "An animal." } },
    })
    expect(text).toMatch(/It is not saved/)
    expect(text).toContain("Explanation: An animal.")
    expect(await readSettings()).toEqual(settings)
  })

  it("starts from the version before it, in the same step and in a later turn", async () => {
    const { draft, newTurn, keep } = setup()
    const [first, second] = await Promise.all([
      draft(shorter),
      draft({ action: "Explain", parts: [{ name: "Example", description: "A sentence." }] }),
    ])
    expect(second.version!.action.systemPrompt).toBe(first.version!.action.systemPrompt)

    keep(first)
    keep(second)
    const third = await newTurn().draft({ action: "explain", name: "Explain it" })
    expect(third.version).toMatchObject({
      action: { name: "Explain it", systemPrompt: "Explain the text in one line of English." },
      // What an undo puts back is what the settings have.
      from: explain,
    })
    expect(third.version!.action.outputSchema.map(({ name }) => name)).toEqual([
      "Explanation",
      "Example",
    ])
  })

  it("starts from the settings once the action was changed there", async () => {
    const { draft, newTurn, keep } = setup()
    keep(await draft(shorter))
    await changeSettings(({ selectionToolbar }) => {
      selectionToolbar.customActions[0]!.systemPrompt = "Explain it in English, kindly."
    })

    const { version } = await newTurn().draft(shorter)
    expect(version!.action.systemPrompt).toBe("Explain it in one line of English, kindly.")
  })

  it("starts from the version the user saved, when they passed over a later one", async () => {
    const { draft, newTurn, keep } = setup()
    const first = await draft(shorter)
    keep(first)
    keep(await draft({ action: "Explain", parts: [{ name: "Example", description: "One." }] }))
    await save(first.version!)

    const { version, text } = await newTurn().draft({ action: "Explain", name: "Explain it" })
    expect(version!.action).toEqual({ ...first.version!.action, name: "Explain it" })
    // The model has the example in mind, and would put it back.
    expect(text).toMatch(/without what only your last version had/)
  })

  it("leaves nothing to save when it takes back what was never saved, and the next starts there", async () => {
    const { draft } = setup()
    await draft(shorter)
    const back = await draft({
      action: "Explain",
      edits: [{ find: "in one line of English", replace: "in English" }],
    })
    expect(back.version!.action).toEqual(toActionDefinition(explain))
    expect(back.text).toMatch(/There is nothing to save/)
    expect(back.text).not.toContain("sidePanel.chat.actionVersion.save")

    const next = await draft({ action: "Explain", name: "Explain it" })
    expect(next.version!.action).toEqual({ ...toActionDefinition(explain), name: "Explain it" })
  })

  it("starts over from the settings when the user turns it down, for what they had or want instead", async () => {
    const { draft, runAction } = setup()
    const startOver = { action: "Explain", start_over: true }
    expect((await draft(startOver)).text).toMatch(/nothing to take back/)
    expect(runAction).not.toHaveBeenCalled()

    await draft(shorter)
    const instead = await draft({ ...startOver, name: "Explain it" })
    expect(instead.version!.action).toEqual({ ...toActionDefinition(explain), name: "Explain it" })
    const back = await draft(startOver)
    expect(back.version!.action).toEqual(toActionDefinition(explain))
  })

  it("brings back a part it took out as the part it was, also once that was saved", async () => {
    const outputSchema = [
      { id: "b", name: "Origin", type: "string", description: "Where it comes from." } as const,
      ...explain.outputSchema,
    ]
    await changeSettings(({ selectionToolbar }) => {
      selectionToolbar.customActions[0]!.outputSchema = outputSchema
    })
    const { draft, newTurn, keep } = setup()
    const without = await draft({ action: "Explain", parts: [{ name: "Origin", remove: true }] })
    keep(without)
    const bringBack = { action: "Explain", parts: [{ name: "Origin" }] }
    expect((await newTurn().draft(bringBack)).version!.action.outputSchema).toEqual(outputSchema)

    await save(without.version!)
    expect((await newTurn().draft(bringBack)).version!.action.outputSchema).toEqual(outputSchema)
  })

  it("is told to write no Markdown, but not for that of the text itself", async () => {
    const { draft, runAction } = setup()
    runAction.mockResolvedValue({
      output: { Explanation: "An **animal**." },
      thinking: { status: "complete", text: "" },
    })
    expect((await draft(shorter)).text).toMatch(/Markdown marks/)
    const rename = { action: "Explain", name: "Explain it", text: "a **frog**" }
    expect((await draft(rename)).text).not.toMatch(/Markdown marks/)
  })

  it("is not made when its AI fails, and the user can fix what the failure asks for", async () => {
    const { draft, runAction } = setup()
    const action = { kind: "sign-in" } as never
    runAction.mockRejectedValue(new BackgroundStreamError("401", "Sign in first.", { action }))
    const output = await draft(shorter)
    expect(output).toMatchObject({ isError: true, action })
    expect(output.text).toContain("Sign in first.")
    expect(output.version).toBeUndefined()

    runAction.mockResolvedValue({
      output: null,
      thinking: { status: "complete", text: "" },
    } as never)
    expect(await draft(shorter)).toMatchObject({ isError: true })
  })

  it("is stopped with the answer, not told as a failure of the action", async () => {
    const { draft, runAction } = setup()
    const stop = new AbortController()
    runAction.mockImplementation(async (_payload, signal) => {
      stop.abort()
      expect(signal?.aborted).toBe(true)
      throw new DOMException("Stopped", "AbortError")
    })
    await expect(draft(shorter, stop.signal)).rejects.toThrow("Stopped")
  })

  it("is one of at most three an answer makes, however many it asks for at once", async () => {
    const { draft, newTurn, runAction } = setup()
    const outputs = await Promise.all(
      ["One", "Two", "Three", "Four"].map(async (name) => await draft({ action: "explain", name })),
    )
    expect(outputs.map((output) => Boolean(output.version))).toEqual([true, true, true, false])
    expect(runAction).toHaveBeenCalledTimes(MAX_VERSIONS_PER_TURN)
    expect((await newTurn().draft(shorter)).version).toBeDefined()
  })

  it("is not made of an action that needs a newer version of Read Frog", async () => {
    await storage.setItem(CONFIG_SYNC_LOCKED_ITEM, ["ai_action/explain"])
    const { draft, runAction } = setup()
    expect(await draft(shorter)).toMatchObject({ isError: true })
    expect(runAction).not.toHaveBeenCalled()
  })

  it("is not made when nothing differs", async () => {
    const { draft, runAction } = setup()
    expect((await draft({ action: "Explain", name: "Explain" })).text).toMatch(/changes nothing/)
    expect(runAction).not.toHaveBeenCalled()
  })

  it("is tried on the text the one before it was, until the user selects another", async () => {
    const { draft, newTurn, keep, conversation, runAction } = setup()
    await draft({ ...shorter, text: "toad" })
    const second = await draft({ action: "Explain", name: "Explain it" })
    expect(second.version!.example.selection).toBe("toad")

    keep(second)
    const third = await newTurn().draft({ action: "Explain it", name: "Explain this" })
    expect(third.version!.example.selection).toBe("toad")

    conversation.push({
      id: "u1",
      role: "user",
      parts: [{ type: "data-selection", data: { text: "newt", paragraph: "A newt hid." } }],
    })
    await newTurn().draft({ action: "Explain it", name: "Explain this" })
    expect(runAction.mock.calls.at(-1)![0].prompt).toBe("newt in A newt hid.")
  })

  it("is tried on the text of the action's preview in the settings when nothing is selected", async () => {
    const { draft, runAction } = setup([])
    await changeSettings(({ selectionToolbar }) => {
      selectionToolbar.customActions[0]!.sampleData = {
        selection: "once in a blue moon",
        targetCode: "en",
        values: {},
      }
    })
    expect((await draft(shorter)).version!.example.selection).toBe("once in a blue moon")

    // Read Frog's own have an example in a sentence.
    await draft({ action: DICTIONARY, ...dictionaryChange })
    const { targetCode } = DEFAULT_CONFIG.language
    const { selection } = createLayoutSampleData(dictionary.outputSchema, targetCode)
    const { prompt } = runAction.mock.calls.at(-1)![0]
    expect(prompt).toContain(selection)
    expect(prompt!.length).toBeGreaterThan(selection.length * 3)
  })

  it("is given the page's text only when the action reads it", async () => {
    const { draft, readPageText, runAction } = setup()
    await draft(shorter)
    expect(readPageText).not.toHaveBeenCalled()

    await draft({ action: "Explain", edits: [{ find: "", replace: "Page: {{webContent}}" }] })
    expect(runAction.mock.calls[1]![0].instructions).toContain("Page: All about frogs.")
  })
})

describe("a new AI action", () => {
  const args = {
    name: "Explain",
    icon: "tabler:sparkles",
    instructions: "Rewrite {{selection}} formally.",
    parts: [{ name: "Explanation", description: "The rewritten text." }],
  }

  it("needs a text to be tried on, which nothing in the chat can say for it", async () => {
    const { draft, runAction } = setup([])
    expect((await draft(args)).text).toMatch(/nothing is selected/)
    // The message that asks for the action, as the model reads it.
    const wish = `${actionSubjectText({ kind: "new" })} Rewrite the text formally`
    expect((await draft({ ...args, text: wish })).text).toMatch(/nothing is selected/)
    expect(runAction).not.toHaveBeenCalled()
    expect((await draft({ ...args, text: "gonna" })).version!.example.selection).toBe("gonna")
  })

  it("runs on Built-in AI, under a name no other action has", async () => {
    const { draft } = setup()
    const { version } = await draft(args)
    expect(version).toMatchObject({
      action: { name: "Explain 1" },
      providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
    })
    expect(version!.from).toBeUndefined()
  })

  it("can still be changed once the user took it off the toolbar again", async () => {
    const { draft, newTurn, keep } = setup()
    const first = await draft({ ...args, name: "Formal" })
    keep(first)
    await save(first.version!)
    const friendlier = { action: "Formal", edits: [{ find: "", replace: "Be friendly." }] }
    const second = await newTurn().draft(friendlier)
    keep(second)
    await undo(first.version!)

    const third = await newTurn().draft({ action: "Formal", name: "Friendly" })
    expect(third.version!.action).toEqual({ ...second.version!.action, name: "Friendly" })
    expect(third.version!.from).toBeUndefined()
  })

  it("runs on the AI Chat runs on when that is the user's own", async () => {
    const own = DEFAULT_CONFIG.providersConfig.find(({ provider }) => provider === "openai")!
    await changeSettings((config) => ({
      chat: { ...config.chat, providerId: own.id },
      providersConfig: config.providersConfig.map((provider) =>
        provider.id === own.id ? { ...provider, enabled: true, apiKey: "sk-test" } : provider,
      ) as Config["providersConfig"],
    }))
    const { draft, runAction } = setup()
    const { version } = await draft(args)
    expect(version!.providerId).toBe(own.id)
    expect(runAction.mock.calls[0]![0]).not.toHaveProperty("builtInAiReasoningUse")
  })
})

describe("a change of one of Read Frog's own actions", () => {
  const { name } = dictionary

  it("is a copy that runs as the original does, and the original's id means it from then on", async () => {
    const { draft, newTurn, keep, runAction, read } = setup([ran(DICTIONARY, name)])
    const first = await draft({ action: name, ...dictionaryChange })
    expect(first.version).toMatchObject({ from: { id: DICTIONARY }, replaces: DICTIONARY })
    const { id } = first.version!.action
    expect(id).not.toBe(DICTIONARY)
    expect(runAction.mock.calls[0]![0].builtInAiReasoningUse).toBe(DICTIONARY)

    // Not saved yet: the next version is of the same copy.
    expect(await read(DICTIONARY)).toContain("Look at {{paragraphs}} only.")
    keep(first)
    const second = await newTurn().draft({ action: DICTIONARY, name: "Words" })
    expect(second.version).toMatchObject({
      action: { id, name: "Words" },
      from: { id: DICTIONARY },
      replaces: DICTIONARY,
    })

    // Saved: it is an action of the user's own.
    await save(first.version!)
    const third = await newTurn().draft({ action: DICTIONARY, name: "Words" })
    expect(third.version).toMatchObject({ action: { id }, from: { id }, replaces: DICTIONARY })
    expect(runAction.mock.calls.at(-1)![0].builtInAiReasoningUse).toBe(id)
  })

  it("can take back the original's name, and stays the one copy of this chat", async () => {
    const { draft, newTurn, keep } = setup([ran(DICTIONARY, name)])
    const first = await draft({ action: name, name: "Words" })
    keep(first)
    const back = await newTurn().draft({ action: "Words", name })
    keep(back)
    const { id } = first.version!.action
    expect(back.version!.action).toEqual({ ...toActionDefinition(dictionary), id })
    expect(back.text).toMatch(/There is nothing to save/)

    const third = await newTurn().draft({ action: name, name: "Words" })
    keep(third)
    expect(third.version).toMatchObject({ action: { id }, from: { id: DICTIONARY } })
    // The original has that name too, turned off.
    await save(third.version!)
    expect((await newTurn().draft({ action: "Words", name })).version!.action.name).toBe(name)
  })
})

describe("reading the AI actions", () => {
  it("lists them as they stand in the chat, and gives the one named", async () => {
    const { draft, read } = setup()
    await draft(shorter)
    await draft({
      name: "Formal",
      instructions: "Rewrite {{selection}} formally.",
      parts: [{ name: "Text", description: "The rewritten text." }],
    })

    const list = await read()
    expect(list).toMatch(
      /"Explain" \(id explain; the user's own; changed in this chat, not saved\)/,
    )
    expect(list).toMatch(/"Formal" \(id .+; a new one from this chat, not saved\): Text/)
    expect(await read("explain")).toContain("Explain the text in one line of English.")
    expect(await read("Nothing")).toMatch(/There is no AI action named "Nothing"/)
  })

  it("takes a name two actions share for the one that is on, and of those the one this chat is about", async () => {
    const twin = (id: string, enabled: boolean) => ({
      ...explain,
      id,
      enabled,
      systemPrompt: `This is ${id}.`,
    })
    await changeSettings(({ selectionToolbar }) => {
      selectionToolbar.customActions = [twin("off", false), twin("on", true), twin("ran", true)]
    })
    expect(await setup([]).read("Explain")).toContain("This is on.")
    expect(await setup([ran("ran", "Explain")]).read("Explain")).toContain("This is ran.")
    expect(
      await setup([
        {
          id: "u0",
          role: "user",
          parts: [
            {
              type: "data-action",
              data: { kind: "change", actionId: "ran", name: "Explain", icon: "tabler:star" },
            },
          ],
        },
      ]).read("Explain"),
    ).toContain("This is ran.")
  })
})
