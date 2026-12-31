import type { ModelMessage } from "ai"
import type { ChatCompactionData, ChatTurnState, ChatUIMessage } from "../types"
import { validateModelMessages } from "ai"
import { describe, expect, it } from "vitest"
import { cardRunText } from "../card"
import { CLEARED_RESULT_NOTE } from "../context"
import { DECLINED_CALL_NOTE } from "../endings"
import { LEFT_OUT_IMAGE_NOTES } from "../images"
import { KEPT_TOOL_RESULT_MAX_TOKENS, projectContext } from "../projection"
import { estimateTokens } from "../tokens"

type Part = ChatUIMessage["parts"][number]

const FINGERPRINT = "model-a"
const SIGNATURE = { anthropic: { signature: "sig" } }
const ITEM = { openai: { itemId: "fc_1" } }

const question = (id: string, text: string): ChatUIMessage => ({
  id,
  role: "user",
  metadata: { tabId: 7 },
  parts: [{ type: "text", text }],
})

const answer = (
  id: string,
  parts: Part[],
  metadata: { turn?: ChatTurnState; fingerprint?: string } = {},
): ChatUIMessage => ({
  id,
  role: "assistant",
  metadata: { turn: { status: "done" }, fingerprint: FINGERPRINT, ...metadata },
  parts,
})

/** A step that thinks, then reads the page. */
const reads = (callId: string, page: string, toolName = "read_page"): Part[] => [
  { type: "step-start" },
  {
    type: "reasoning",
    text: "I should read the page.",
    state: "done",
    providerMetadata: SIGNATURE,
  },
  {
    type: "dynamic-tool",
    toolCallId: callId,
    toolName,
    state: "output-available",
    input: {},
    output: { text: page },
    callProviderMetadata: ITEM,
  },
]

/** A step that answers. */
const says = (text: string): Part[] => [
  { type: "step-start" },
  { type: "text", text, state: "done", providerMetadata: { openai: { itemId: "msg_1" } } },
]

const record = (data: ChatCompactionData, id = "compaction-0"): Part => ({
  type: "data-compaction",
  id,
  data,
})

const project = async (log: ChatUIMessage[], options: { cutAll?: boolean } = {}) =>
  await projectContext(log, { fingerprint: FINGERPRINT, ...options })

const LONG_PAGE = "frog ".repeat(4_000)

function toolResults(messages: ModelMessage[]): string[] {
  return messages.flatMap((message) =>
    message.role === "tool"
      ? message.content.flatMap((part) =>
          part.type === "tool-result" &&
          (part.output.type === "text" || part.output.type === "error-text")
            ? [part.output.value]
            : [],
        )
      : [],
  )
}

function reasonings(messages: ModelMessage[]): number {
  return messages.filter(
    (message) =>
      message.role === "assistant" &&
      typeof message.content !== "string" &&
      message.content.some((part) => part.type === "reasoning"),
  ).length
}

describe("projectContext", () => {
  it("gives the model the conversation as it was said, step by step", async () => {
    const messages = await project([
      question("u1", "What is on the page?"),
      answer("a1", [...reads("call_1", "The page is about frogs."), ...says("It is about frogs.")]),
    ])

    expect(messages).toEqual([
      { role: "user", content: [{ type: "text", text: "What is on the page?" }] },
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "I should read the page.", providerOptions: SIGNATURE },
          {
            type: "tool-call",
            toolCallId: "call_1",
            toolName: "read_page",
            input: {},
            providerOptions: ITEM,
          },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "call_1",
            toolName: "read_page",
            output: { type: "text", value: "The page is about frogs." },
            providerOptions: ITEM,
          },
        ],
      },
      {
        role: "assistant",
        content: [
          {
            type: "text",
            text: "It is about frogs.",
            providerOptions: { openai: { itemId: "msg_1" } },
          },
        ],
      },
    ])
  })

  it("gives a conversation that opens with a selection card the card's answer as the first answer", async () => {
    const card = {
      source: { kind: "action" as const, actionId: "dictionary" },
      name: "Dictionary",
      targetCode: "en" as const,
    }
    const messages = await project([
      {
        id: "u0",
        role: "user",
        metadata: { tabId: 7 },
        parts: [
          { type: "data-selection", data: { text: "consolidates" } },
          { type: "data-cardRun", data: card },
        ],
      },
      answer(
        "a0",
        [
          {
            type: "data-card",
            data: {
              ...card,
              selection: "consolidates",
              answer: { Term: "consolidate", Definition: "to make stronger" },
              provider: "DeepSeek",
            },
          },
        ],
        { fingerprint: undefined },
      ),
      question("u1", "And in a sentence?"),
    ])

    expect(messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: cardRunText(card) },
          { type: "text", text: "<selection>\nconsolidates\n</selection>" },
        ],
      },
      {
        role: "assistant",
        content: [{ type: "text", text: "Term: consolidate\nDefinition: to make stronger" }],
      },
      { role: "user", content: [{ type: "text", text: "And in a sentence?" }] },
    ])
  })

  it("gives a failed call's result as a failure", async () => {
    const messages = await project([
      question("u1", "Read it"),
      answer("a1", [
        { type: "step-start" },
        {
          type: "dynamic-tool",
          toolCallId: "call_1",
          toolName: "read_page",
          state: "output-available",
          input: {},
          output: { text: "This page cannot be read.", isError: true },
        },
        {
          type: "dynamic-tool",
          toolCallId: "call_2",
          toolName: "read_page",
          state: "output-error",
          input: {},
          errorText: "The call was stopped.",
        },
      ]),
    ])

    const results = messages.flatMap((message) => (message.role === "tool" ? message.content : []))
    expect(results.map((part) => part.type === "tool-result" && part.output)).toEqual([
      { type: "error-text", value: "This page cannot be read." },
      { type: "error-text", value: "The call was stopped." },
    ])
  })

  it("adds to the end of what it gave before, whatever is added to the conversation", async () => {
    const first = [question("u1", "What is on the page?"), answer("a1", reads("call_1", "Frogs."))]
    const second = [
      first[0]!,
      answer("a1", [...reads("call_1", "Frogs."), ...reads("call_2", "More frogs.")]),
    ]
    const third = [
      first[0]!,
      answer("a1", [
        ...reads("call_1", "Frogs."),
        ...reads("call_2", "More frogs."),
        ...says("It is about frogs."),
      ]),
    ]
    const fourth = [...third, question("u2", "And toads?"), answer("a2", [])]

    const requests = await Promise.all(
      [first, second, third, fourth].map(async (log) => project(log)),
    )
    for (let index = 1; index < requests.length; index++) {
      const before = requests[index - 1]!
      expect(requests[index]!.slice(0, before.length)).toEqual(before)
    }
  })

  it("reads a tool's result the same whichever tools the turn has, a made-up one's too", async () => {
    const messages = await project([
      question("u1", "Save it"),
      answer("a1", reads("call_1", "Saved 1 note.", "create_notes")),
    ])
    expect(toolResults(messages)).toEqual(["Saved 1 note."])
  })

  it("sends a call to a name no provider takes under one they do, with its result", async () => {
    const messages = await project([
      question("u1", "Read it"),
      answer("a1", [
        { type: "step-start" },
        {
          type: "dynamic-tool",
          toolCallId: "call_1",
          toolName: "multi_tool_use.parallel",
          state: "output-error",
          // The model's own text: it could not be read as JSON.
          input: "{broken",
          errorText: "No such tool.",
        },
      ]),
    ])

    expect(messages.slice(1)).toEqual([
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: "call_1",
            toolName: "multi_tool_use_parallel",
            input: {},
          },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "call_1",
            toolName: "multi_tool_use_parallel",
            output: { type: "error-text", value: "No such tool." },
          },
        ],
      },
    ])
  })

  // A provider that streams a call's input has the AI SDK keep the call by its name.
  it("sends a made-up call that was kept by its name the same way", async () => {
    const messages = await project([
      question("u1", "Read it"),
      answer("a1", [
        { type: "step-start" },
        {
          type: "tool-functions.read_page",
          toolCallId: "call_1",
          state: "output-error",
          input: {},
          errorText: "No such tool.",
        },
      ]),
    ])
    expect(messages.slice(1)).toEqual([
      {
        role: "assistant",
        content: [
          { type: "tool-call", toolCallId: "call_1", toolName: "functions_read_page", input: {} },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "call_1",
            toolName: "functions_read_page",
            output: { type: "error-text", value: "No such tool." },
          },
        ],
      },
    ])
  })

  it("leaves out a call that nothing answered", async () => {
    const messages = await project([
      question("u1", "Read it"),
      answer("a1", [
        { type: "step-start" },
        { type: "text", text: "Reading.", state: "done" },
        {
          type: "dynamic-tool",
          toolCallId: "call_1",
          toolName: "read_page",
          state: "input-available",
          input: {},
        },
      ]),
    ])
    expect(messages.slice(1)).toEqual([
      { role: "assistant", content: [{ type: "text", text: "Reading." }] },
    ])
  })

  describe("calls that waited for the user", () => {
    const deleteCall = (callId: string, part: Partial<Part>): Part =>
      ({
        type: "dynamic-tool",
        toolCallId: callId,
        toolName: "delete_notes",
        input: { ids: ["n1"] },
        ...part,
      }) as Part

    it("gives a call the user did not allow as one that failed, with why", async () => {
      const messages = await project([
        question("u1", "Delete it"),
        answer("a1", [
          { type: "step-start" },
          deleteCall("call_1", {
            state: "output-denied",
            approval: { id: "ap_1", approved: false, reason: DECLINED_CALL_NOTE },
          }),
        ]),
      ])
      const results = messages.flatMap((message) =>
        message.role === "tool" ? message.content : [],
      )
      expect(results.map((part) => part.type === "tool-result" && part.output)).toEqual([
        { type: "error-text", value: DECLINED_CALL_NOTE },
      ])
    })

    it("sends a call the user allowed as a plain call and result, and nothing of the decision", async () => {
      const messages = await project([
        question("u1", "Delete it"),
        answer("a1", [
          { type: "step-start" },
          deleteCall("call_1", {
            state: "output-available",
            output: { text: "Deleted 1 note." },
            approval: { id: "ap_1", approved: true, descriptor: { notebase: "Words" } },
          }),
        ]),
      ])
      expect(JSON.stringify(messages)).not.toContain("approval")
      expect(JSON.stringify(messages)).not.toContain("Words")
      expect(messages.at(-1)).toMatchObject({
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "call_1" }],
      })
    })

    it("leaves out a call that still waits, or was allowed and has not run", async () => {
      const messages = await project([
        question("u1", "Delete it"),
        answer(
          "a1",
          [
            { type: "step-start" },
            { type: "text", text: "Deleting.", state: "done" },
            deleteCall("call_1", { state: "approval-requested", approval: { id: "ap_1" } }),
            deleteCall("call_2", {
              state: "approval-responded",
              approval: { id: "ap_2", approved: true },
            }),
          ],
          { turn: { status: "running" } },
        ),
      ])
      expect(messages.slice(1)).toEqual([
        { role: "assistant", content: [{ type: "text", text: "Deleting." }] },
      ])
    })
  })

  describe("what a provider attached to its answers", () => {
    it("goes back with an answer written under the same model, prompt and tools", async () => {
      const messages = await project([
        question("u1", "Read it"),
        answer("a1", reads("call_1", "Frogs.")),
      ])
      expect(JSON.stringify(messages)).toContain("sig")
    })

    it("is left out of an answer written under another, and of that one only", async () => {
      const messages = await project([
        question("u1", "Read it"),
        answer("a1", reads("call_1", "Frogs."), { fingerprint: "model-b" }),
        question("u2", "Again"),
        answer("a2", reads("call_2", "Toads.")),
      ])

      expect(reasonings(messages)).toBe(1)
      expect(messages[1]).toEqual({
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "call_1", toolName: "read_page", input: {} }],
      })
      expect(toolResults(messages)).toEqual(["Frogs.", "Toads."])
    })

    it("is left out before a record, and goes back after it", async () => {
      const messages = await project([
        question("u1", "Read it"),
        answer("a1", [
          ...reads("call_1", LONG_PAGE),
          record({ state: "done", kind: "state" }),
          ...reads("call_2", "Toads."),
        ]),
      ])

      expect(reasonings(messages)).toBe(1)
      expect(messages[3]).toMatchObject({
        role: "assistant",
        content: [{ type: "reasoning" }, { type: "tool-call", toolCallId: "call_2" }],
      })
      // Nothing the user saw is cut for it.
      expect(toolResults(messages)).toEqual([LONG_PAGE, "Toads."])
    })
  })

  describe("a record that cuts", () => {
    /** Whether a line stands where the page's text was. */
    const leftOut = (text: string) => text === CLEARED_RESULT_NOTE

    // The model has said nothing from them yet: without them it reads the page again.
    it("leaves the results of the turn it was written in as they were", async () => {
      const messages = await project([
        question("u1", "Read it all"),
        answer("a1", [
          ...reads("call_1", LONG_PAGE),
          ...reads("call_2", LONG_PAGE),
          record({ state: "done", kind: "trimmed" }),
          ...reads("call_3", LONG_PAGE),
        ]),
      ])

      expect(toolResults(messages)).toEqual([LONG_PAGE, LONG_PAGE, LONG_PAGE])
      // What came before the turn may have changed, so nothing the provider
      // tied to the steps before the record goes back.
      expect(reasonings(messages)).toBe(1)
    })

    // What a notebook tool answered, such as what was saved, stays to be read.
    it("gives a result that is not large as it was", async () => {
      const small = "x".repeat(KEPT_TOOL_RESULT_MAX_TOKENS * 3)
      expect(estimateTokens(small)).toBe(KEPT_TOOL_RESULT_MAX_TOKENS)
      const messages = await project([
        question("u1", "Save it"),
        answer("a1", [...reads("call_1", small), ...reads("call_2", `${small}xxx`)]),
        question("u2", "And now?"),
        answer("a2", [record({ state: "done", kind: "trimmed" })]),
      ])
      const [first, second] = toolResults(messages)
      expect(first).toBe(small)
      expect(second).not.toContain("x")
    })

    it("leaves out the large results of every turn before the one it was written in", async () => {
      const messages = await project([
        question("u1", "Read it"),
        answer("a1", [...reads("call_1", LONG_PAGE), ...says("Frogs.")]),
        question("u2", "And now?"),
        answer("a2", [record({ state: "done", kind: "trimmed" }), ...reads("call_2", LONG_PAGE)]),
      ])

      const [first, second] = toolResults(messages)
      expect(leftOut(first!)).toBe(true)
      expect(second).toBe(LONG_PAGE)
    })

    it("leaves whole what a failed answer read, for the answer that goes on after it", async () => {
      const messages = await project([
        question("u0", "Read the other page"),
        answer("a0", [...reads("call_0", LONG_PAGE), ...says("Toads.")]),
        question("u1", "Read it"),
        answer("a1", [...reads("call_1", LONG_PAGE), ...reads("call_2", LONG_PAGE)], {
          turn: { status: "failed", kind: "error", error: { message: "No network" } },
        }),
        answer("a2", [record({ state: "done", kind: "trimmed" })], { turn: { status: "running" } }),
      ])

      const [earlier, first, second] = toolResults(messages)
      expect(leftOut(earlier!)).toBe(true)
      expect(first).toBe(LONG_PAGE)
      expect(second).toBe(LONG_PAGE)
    })

    it("says nothing while it is being written, or when it came to nothing", async () => {
      const whole = await project([
        question("u1", "Read it"),
        answer("a1", reads("call_1", LONG_PAGE)),
      ])
      for (const data of [{ state: "running" }, { state: "done" }] as const) {
        const messages = await project([
          question("u1", "Read it"),
          answer("a1", [...reads("call_1", LONG_PAGE), record(data)]),
        ])
        expect(messages).toEqual(whole)
      }
    })

    it("leaves out everything there is to leave out when asked what the conversation could come to", async () => {
      const messages = await project(
        [
          question("u1", "Read it"),
          answer("a1", [...reads("call_1", LONG_PAGE), ...says("Frogs.")]),
          question("u2", "Read the next part"),
          answer("a2", reads("call_2", LONG_PAGE)),
        ],
        { cutAll: true },
      )
      const [first, second] = toolResults(messages)
      expect(leftOut(first!)).toBe(true)
      // The turn being answered has yet to say anything from what it read.
      expect(second).toBe(LONG_PAGE)
      expect(reasonings(messages)).toBe(0)
    })
  })

  describe("a summary", () => {
    const earlier = [
      question("u1", "First question"),
      answer("a1", [...reads("call_1", LONG_PAGE), ...says("First answer.")]),
      question("u2", "Second question"),
      answer("a2", [...reads("call_2", LONG_PAGE), ...says("Second answer.")]),
      question("u3", "Third question"),
    ]
    const summarized = (keptFrom: string | undefined) => [
      ...earlier,
      answer("a3", [
        record({ state: "done", kind: "summary", summary: " The user asked twice. ", keptFrom }),
        ...says("Third answer."),
      ]),
    ]

    it("stands for every message before the one it keeps from", async () => {
      const messages = await project(summarized("u2"))

      expect(messages[0]).toEqual({
        role: "user",
        content: [
          { type: "text", text: "[Summary of the conversation so far]\nThe user asked twice." },
        ],
      })
      expect(messages[1]).toEqual({
        role: "user",
        content: [{ type: "text", text: "Second question" }],
      })
      expect(JSON.stringify(messages)).not.toContain("First")
    })

    it("gives the turns it keeps without their large tool results and with nothing a provider tied to them", async () => {
      const messages = await project(summarized("u2"))
      expect(toolResults(messages)[0]).toBe(CLEARED_RESULT_NOTE)
      expect(reasonings(messages)).toBe(0)
      expect(messages.at(-1)).toEqual({
        role: "assistant",
        content: [
          { type: "text", text: "Third answer.", providerOptions: { openai: { itemId: "msg_1" } } },
        ],
      })
    })

    it("always gives the question being answered as it was asked", async () => {
      for (const keptFrom of [undefined, "gone", "a3"]) {
        const messages = await project(summarized(keptFrom))
        expect(messages[1]).toEqual({
          role: "user",
          content: [{ type: "text", text: "Third question" }],
        })
        expect(messages).toHaveLength(3)
      }
    })

    it("gives the conversation whole again to an answer written without the record", async () => {
      const withoutTheAnswer = await project([...earlier, answer("a3", [])])
      expect(JSON.stringify(withoutTheAnswer)).toContain("First question")
      expect(toolResults(withoutTheAnswer)).toEqual([LONG_PAGE, LONG_PAGE])
    })

    it("is the last one written that counts", async () => {
      const messages = await project([
        ...summarized("u2"),
        question("u4", "Fourth question"),
        answer("a4", [
          record({ state: "done", kind: "summary", summary: "Three questions.", keptFrom: "u4" }),
        ]),
      ])
      expect(messages).toEqual([
        {
          role: "user",
          content: [
            { type: "text", text: "[Summary of the conversation so far]\nThree questions." },
          ],
        },
        { role: "user", content: [{ type: "text", text: "Fourth question" }] },
      ])
    })
  })

  describe("an answer that did not end", () => {
    const stopped: ChatTurnState = { status: "stopped" }
    const failed: ChatTurnState = {
      status: "failed",
      kind: "error",
      error: { message: "No network" },
    }

    it("is closed, after what it wrote, before the user's next message", async () => {
      const messages = await project([
        question("u1", "Tell me"),
        answer("a1", [{ type: "step-start" }, { type: "text", text: "Frogs are", state: "done" }], {
          turn: stopped,
        }),
        question("u2", "Go on"),
      ])
      expect(messages[1]).toEqual({
        role: "assistant",
        content: [
          { type: "text", text: "Frogs are" },
          { type: "text", text: "(The user stopped this answer here.)" },
        ],
      })
    })

    it("is closed in a line of its own after tool results, which would read as a turn still running", async () => {
      const messages = await project([
        question("u1", "Read it"),
        answer("a1", reads("call_1", "Frogs."), { turn: failed }),
        question("u2", "Go on"),
      ])
      expect(messages.slice(3)).toEqual([
        {
          role: "assistant",
          content: [{ type: "text", text: "(This answer ended here, before it was finished.)" }],
        },
        { role: "user", content: [{ type: "text", text: "Go on" }] },
      ])
    })

    it("is closed even when it wrote nothing", async () => {
      const messages = await project([
        question("u1", "Tell me"),
        answer("a1", [], { turn: failed }),
        question("u2", "Go on"),
      ])
      expect(messages.map((message) => message.role)).toEqual(["user", "assistant", "user"])
    })

    it("is left open for the answer that goes on from it, and when it is the last message", async () => {
      const goingOn = await project([
        question("u1", "Read it"),
        answer("a1", reads("call_1", "Frogs."), { turn: failed }),
        answer("a2", [], { turn: { status: "running" } }),
      ])
      expect(goingOn.at(-1)?.role).toBe("tool")

      const last = await project([
        question("u1", "Read it"),
        answer("a1", reads("call_1", "Frogs."), { turn: stopped }),
      ])
      expect(last.at(-1)?.role).toBe("tool")
    })

    it("closes no answer that ended, nor one kept before answers said how they ended", async () => {
      const messages = await project([
        question("u1", "Tell me"),
        { id: "a1", role: "assistant", parts: says("Frogs.") },
        question("u2", "Go on"),
      ])
      expect(JSON.stringify(messages)).not.toContain("ended here")
    })
  })

  // Conversations made at random, by a generator that always makes the same ones.
  describe("of any conversation", () => {
    function generator(seed: number) {
      let state = seed
      return (below: number) => {
        state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
        return state % below
      }
    }

    function randomLog(seed: number): ChatUIMessage[] {
      const next = generator(seed)
      const log: ChatUIMessage[] = []
      let call = 0
      const turns = 1 + next(5)
      for (let turn = 0; turn < turns; turn++) {
        log.push(question(`u${turn}`, `Question ${turn}`))
        const answers = 1 + next(2)
        for (let index = 0; index < answers; index++) {
          const parts: Part[] = []
          if (next(4) === 0) {
            const kinds = ["state", "trimmed", "summary", undefined] as const
            const kind = kinds[next(kinds.length)]
            parts.push(
              record({
                state: "done",
                ...(kind && { kind }),
                ...(kind === "summary" && {
                  summary: `Summary ${turn}`,
                  keptFrom: `u${next(turn + 1)}`,
                }),
              }),
            )
          }
          const steps = next(4)
          for (let step = 0; step < steps; step++) {
            const toolName = next(5) === 0 ? "functions.read page" : "read_page"
            parts.push(...reads(`call_${call++}`, "frog ".repeat(next(3_000)), toolName))
            if (next(5) === 0) parts.push(record({ state: "done", kind: "trimmed" }, `r${call}`))
          }
          if (next(3) > 0) parts.push(...says(`Answer ${turn}`))
          if (next(6) === 0) {
            parts.push({
              type: "dynamic-tool",
              toolCallId: `call_${call++}`,
              toolName: "read_page",
              state: "input-available",
              input: {},
            })
          }
          const statuses = [
            { status: "done" },
            { status: "stopped" },
            { status: "failed", kind: "error", error: { message: "x" } },
          ] as const
          log.push(
            answer(`a${turn}-${index}`, parts, {
              turn: statuses[next(statuses.length)],
              fingerprint: next(4) === 0 ? "model-b" : FINGERPRINT,
            }),
          )
        }
      }
      return log
    }

    const SEEDS = Array.from({ length: 200 }, (_, index) => index + 1)

    /** What a provider would refuse the messages for. */
    function faultsOf(messages: ModelMessage[]): string[] {
      const { issues } = validateModelMessages({ messages, allowTrailingPendingToolCalls: false })
      const faults = issues.map((issue) => `${issue.code}: ${issue.message}`)
      // Two that the AI SDK leaves to the providers: what a tool may be
      // named, and that a call is answered by the message that follows it.
      const open = new Set<string>()
      for (const message of messages) {
        if (typeof message.content === "string") continue
        for (const part of message.content) {
          if (part.type === "tool-call") {
            open.add(part.toolCallId)
            if (!/^[\w-]{1,64}$/.test(part.toolName)) faults.push(`the tool name ${part.toolName}`)
          } else if (part.type === "tool-result") {
            open.delete(part.toolCallId)
          }
        }
        if (message.role === "tool" && open.size > 0) faults.push("a call not answered at once")
      }
      return faults
    }

    it("gives a conversation every provider takes", async () => {
      for (const seed of SEEDS) {
        expect(faultsOf(await project(randomLog(seed))), `seed ${seed}`).toEqual([])
      }
    })

    it("adds to the end of what it gave when a step is added to the last answer", async () => {
      for (const seed of SEEDS) {
        const log = randomLog(seed)
        const last = log.at(-1)!
        const longer = [
          ...log.slice(0, -1),
          { ...last, parts: [...last.parts, ...reads("call_new", "A new part.")] },
        ]
        const before = await project(log)
        const after = await project(longer)
        expect(after.slice(0, before.length), `seed ${seed}`).toEqual(before)
      }
    })
  })
})

describe("projectContext of images", () => {
  const asking = (id: string, imageIds: string[]): ChatUIMessage => ({
    id,
    role: "user",
    metadata: { tabId: 7 },
    parts: [
      ...imageIds.map((imageId): Part => ({
        type: "data-image",
        data: { id: imageId, mediaType: "image/webp", width: 800, height: 600, bytes: 3 },
      })),
      { type: "text", text: `question ${id}` },
    ],
  })
  const kept = new Map(
    ["a", "b", "c"].map((id) => [id, { mediaType: "image/webp", data: `base64 of ${id}` }]),
  )
  /** What stands for each image of the conversation, in order: its data, or the line in its place. */
  const imagesIn = (messages: ModelMessage[]): string[] =>
    messages.flatMap((message) =>
      message.role === "user" && typeof message.content !== "string"
        ? message.content.flatMap((part) => {
            if (part.type === "file") return typeof part.data === "string" ? [part.data] : []
            return part.type === "text" && part.text.startsWith("[An image") ? [part.text] : []
          })
        : [],
    )
  const projectImages = async (
    log: ChatUIMessage[],
    options: { imageInput?: boolean; cutAll?: boolean } = {},
  ) =>
    imagesIn(
      await projectContext(log, {
        fingerprint: FINGERPRINT,
        imageInput: true,
        images: kept,
        ...options,
      }),
    )

  it("gives a model that reads images each kept image, and says so of one no longer kept", async () => {
    expect(await projectImages([asking("u1", ["a", "gone"])])).toEqual([
      "base64 of a",
      LEFT_OUT_IMAGE_NOTES.missing,
    ])
  })

  it("gives a model that reads none a line in each image's place", async () => {
    expect(await projectImages([asking("u1", ["a"])], { imageInput: false })).toEqual([
      LEFT_OUT_IMAGE_NOTES.model,
    ])
  })

  it("leaves out the images before a record that has the conversation go on without them", async () => {
    const log = [
      asking("u1", ["a"]),
      answer("a1", [record({ state: "done", kind: "images" }, "images")], {
        turn: { status: "failed", kind: "error", error: { message: "No images" } },
      }),
      answer("a2", says("I cannot see it.")),
      asking("u2", ["b"]),
    ]
    expect(await projectImages(log)).toEqual([LEFT_OUT_IMAGE_NOTES.dropped, "base64 of b"])
  })

  it("leaves out the images of the turns before a cut, and keeps the turn's own", async () => {
    const log = [
      asking("u1", ["a"]),
      answer("a1", says("A goliath frog.")),
      asking("u2", ["b"]),
      answer("a2", [...says("A cane toad."), record({ state: "done", kind: "trimmed" })]),
    ]
    expect(await projectImages(log)).toEqual([LEFT_OUT_IMAGE_NOTES.room, "base64 of b"])
    expect(await projectImages(log.slice(0, 3), { cutAll: true })).toEqual([
      LEFT_OUT_IMAGE_NOTES.room,
      "base64 of b",
    ])
  })

  it("gives no image of the messages a summary stands for", async () => {
    const log = [
      asking("u1", ["a"]),
      answer("a1", says("A goliath frog.")),
      asking("u2", ["b"]),
      answer("a2", [
        record({
          state: "done",
          kind: "summary",
          summary: "The user sent a frog.",
          keptFrom: "u2",
        }),
        ...says("A cane toad."),
      ]),
      asking("u3", ["c"]),
    ]
    // The first image goes with the messages the summary stands for; the
    // question the summary was written in is given as it was asked.
    expect(await projectImages(log)).toEqual(["base64 of b", "base64 of c"])
  })
})
