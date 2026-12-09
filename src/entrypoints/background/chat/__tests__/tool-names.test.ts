import type { ModelMessage } from "ai"
import type { LanguageModelV4 } from "../hosted-model"
import { createOpenAICompatible } from "@ai-sdk/openai-compatible"
import { dynamicTool, isStepCount, jsonSchema, streamText } from "ai"
import { describe, expect, it } from "vitest"
import { sendableToolName, withSendableToolNames } from "../tool-names"

type CallOptions = Parameters<LanguageModelV4["doStream"]>[0]
type Prompt = CallOptions["prompt"]

describe("sendableToolName", () => {
  it("leaves the tools' own names as they are", () => {
    for (const name of ["read_page", "list_notes", "create-notes", "undo_review2"]) {
      expect(sendableToolName(name)).toBe(name)
    }
  })

  it.each([
    ["functions.read_page", "functions_read_page"],
    ["multi_tool_use.parallel", "multi_tool_use_parallel"],
    ["read page", "read_page"],
    ["x".repeat(70), "x".repeat(64)],
    ["", "_"],
  ])("makes of %j a name a request may carry", (called, sent) => {
    expect(sendableToolName(called)).toBe(sent)
  })
})

describe("withSendableToolNames", () => {
  /** A model that keeps what each call was sent, and answers nothing. */
  function recordingModel() {
    const sent: CallOptions[] = []
    const model: LanguageModelV4 = {
      specificationVersion: "v4",
      provider: "test",
      modelId: "test-model",
      supportedUrls: {},
      doGenerate() {
        throw new Error("Not used")
      },
      async doStream(options) {
        sent.push(options)
        return { stream: new ReadableStream({ start: (controller) => controller.close() }) }
      },
    }
    return { model, sent }
  }

  const refusal =
    "Model tried to call unavailable tool 'functions.read_page'. Available tools: read_page."
  const prompt: Prompt = [
    { role: "system", content: "You are a reading assistant." },
    { role: "user", content: [{ type: "text", text: "Which frog is the largest?" }] },
    {
      role: "assistant",
      content: [
        { type: "text", text: "I will read the page." },
        { type: "tool-call", toolCallId: "call_1", toolName: "functions.read_page", input: {} },
        { type: "tool-call", toolCallId: "call_2", toolName: "read_page", input: {} },
      ],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "call_1",
          toolName: "functions.read_page",
          output: { type: "error-text", value: refusal },
        },
        {
          type: "tool-result",
          toolCallId: "call_2",
          toolName: "read_page",
          output: { type: "text", value: "The goliath frog." },
        },
      ],
    },
  ]

  // A provider that names the function in a result too, as Gemini does, takes
  // the two only under one name.
  it("sends a call to a tool that is not there, and what answered it, under a name a request may carry", async () => {
    const { model, sent } = recordingModel()
    await withSendableToolNames(model).doStream({ prompt })

    expect(sent[0]!.prompt.slice(0, 2)).toEqual(prompt.slice(0, 2))
    expect(sent[0]!.prompt[2]!.content).toEqual([
      { type: "text", text: "I will read the page." },
      { type: "tool-call", toolCallId: "call_1", toolName: "functions_read_page", input: {} },
      { type: "tool-call", toolCallId: "call_2", toolName: "read_page", input: {} },
    ])
    expect(sent[0]!.prompt[3]!.content).toEqual([
      {
        type: "tool-result",
        toolCallId: "call_1",
        toolName: "functions_read_page",
        // What the model reads of the call still says the name it used.
        output: { type: "error-text", value: refusal },
      },
      {
        type: "tool-result",
        toolCallId: "call_2",
        toolName: "read_page",
        output: { type: "text", value: "The goliath frog." },
      },
    ])
    // The conversation itself is not written to.
    expect(prompt[2]!.content[1]).toMatchObject({ toolName: "functions.read_page" })
  })

  it("is still the provider's model to whoever asks which one it is", () => {
    const { model } = recordingModel()
    expect(withSendableToolNames(model)).toMatchObject({ provider: "test", modelId: "test-model" })
  })

  // OpenAI's chat completions, behind most gateways, answer a request whose
  // history names a function with a dot in it with 400, and so every request
  // of the conversation from then on.
  it("goes on with a turn in which the model called a tool that is not there, on an OpenAI-compatible provider", async () => {
    const requests: { messages: { role: string; tool_calls?: unknown[] }[] }[] = []
    const chunk = (delta: object, finishReason: string | null) =>
      `data: ${JSON.stringify({
        id: "chatcmpl-1",
        object: "chat.completion.chunk",
        created: 1,
        model: "test-model",
        choices: [{ index: 0, delta, finish_reason: finishReason }],
      })}\n\n`
    const answers = [
      chunk(
        {
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: "call_1",
              type: "function",
              function: { name: "multi_tool_use.parallel", arguments: "{}" },
            },
          ],
        },
        null,
      ) + chunk({}, "tool_calls"),
      chunk({ role: "assistant", content: "The goliath frog." }, null) + chunk({}, "stop"),
    ]
    const provider = createOpenAICompatible({
      name: "gateway",
      baseURL: "https://gateway.test/v1",
      apiKey: "test-key",
      fetch: async (_url, init) => {
        requests.push(JSON.parse(init!.body as string))
        return new Response(`${answers[requests.length - 1]}data: [DONE]\n\n`, {
          headers: { "content-type": "text/event-stream" },
        })
      },
    })

    const kept: ModelMessage[][] = []
    const result = streamText({
      model: withSendableToolNames(provider.languageModel("test-model")),
      messages: [{ role: "user", content: "Which frog is the largest?" }],
      tools: {
        read_page: dynamicTool({
          description: "Read the page.",
          inputSchema: jsonSchema({ type: "object" }),
          execute: async () => "The goliath frog.",
        }),
      },
      stopWhen: isStepCount(3),
      onError: () => {},
      onStepEnd: (step) => {
        kept.push(step.response.messages)
      },
    })

    expect(await result.text).toBe("The goliath frog.")
    expect(requests).toHaveLength(2)
    expect(requests[1]!.messages.find(({ role }) => role === "assistant")!.tool_calls).toEqual([
      {
        id: "call_1",
        type: "function",
        function: { name: "multi_tool_use_parallel", arguments: "{}" },
      },
    ])
    // The conversation that is kept names the call as the model made it.
    expect(JSON.stringify(kept[0])).toContain('"toolName":"multi_tool_use.parallel"')
  })
})
