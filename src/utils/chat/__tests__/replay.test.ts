import type { ChatUIMessage, ChatUIMessageChunk } from "../types"
import { readUIMessageStream } from "ai"
import { describe, expect, it } from "vitest"
import { DECLINED_CALL_NOTE } from "../endings"
import { chunksOfAnswer } from "../replay"

type Part = ChatUIMessage["parts"][number]

/** The answer the panel puts together from the chunks, as it does from a turn's. */
async function rebuild(parts: readonly Part[]): Promise<Part[]> {
  const chunks: ChatUIMessageChunk[] = [
    { type: "start", messageId: "a1" },
    ...chunksOfAnswer(parts),
    { type: "finish" },
  ]
  let rebuilt: Part[] = []
  for await (const message of readUIMessageStream<ChatUIMessage>({
    stream: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk)
        controller.close()
      },
    }),
  })) {
    rebuilt = message.parts
  }
  return rebuilt
}

const call = (id: string, part: Partial<Part>): Part =>
  ({
    type: "dynamic-tool",
    toolCallId: id,
    toolName: "delete_notes",
    title: "Delete notes",
    input: { ids: ["n1"] },
    ...part,
  }) as Part

describe("chunksOfAnswer", () => {
  it("writes an answer that waited into the panel as it stood, the user's decisions too", async () => {
    const parts: Part[] = [
      { type: "step-start" },
      { type: "reasoning", id: "r1", text: "They asked to delete it.", state: "done" },
      { type: "text", text: "Deleting the note.", state: "done" },
      {
        type: "dynamic-tool",
        toolCallId: "call_r",
        toolName: "read_page",
        state: "output-available",
        input: {},
        output: { text: "Frogs." },
      },
      call("call_1", {
        state: "approval-responded",
        approval: { id: "ap_1", approved: true, descriptor: { notebase: "Words" } },
      }),
      call("call_2", {
        state: "output-denied",
        approval: { id: "ap_2", approved: false, reason: DECLINED_CALL_NOTE },
      }),
      { type: "data-compaction", id: "compaction-0", data: { state: "done", kind: "trimmed" } },
    ]

    expect(await rebuild(parts)).toEqual(parts)
  })

  it("leaves out what a provider attached, which the panel never shows", async () => {
    const rebuilt = await rebuild([
      { type: "step-start" },
      {
        type: "text",
        text: "Hi.",
        state: "done",
        providerMetadata: { openai: { itemId: "msg_1" } },
      },
    ])
    expect(rebuilt).toEqual([{ type: "step-start" }, { type: "text", text: "Hi.", state: "done" }])
  })

  it("writes nothing for an answer that has nothing yet", () => {
    expect(chunksOfAnswer([])).toEqual([])
  })
})
