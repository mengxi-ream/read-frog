import type { ChatToolEntry } from "../tools"
import type { ToolEffect } from "@/utils/chat/permissions"
import type { ChatToolOutput } from "@/utils/chat/types"
import { describe, expect, it, vi } from "vitest"
import { STOPPED_CALL_NOTE } from "@/utils/chat/endings"
import { toToolSet } from "../tools"

const entry = (run: ChatToolEntry["run"], effect: ToolEffect = "change"): ChatToolEntry => ({
  name: "list_notes",
  description: "Lists notes.",
  title: "List notes",
  effect,
  inputSchema: { type: "object" },
  run,
})

type Admit = (output: ChatToolOutput, readOnly: boolean) => ChatToolOutput

const call = async (
  entries: ChatToolEntry[],
  input: unknown,
  options: { abortSignal?: AbortSignal; admit?: Admit } = {},
) =>
  await toToolSet(entries, options.admit ?? ((output) => output)).list_notes!.execute!(input, {
    toolCallId: "call_1",
    messages: [],
    abortSignal: options.abortSignal,
  } as never)

describe("toToolSet", () => {
  it("gives the model each tool as its entry describes it", () => {
    const tools = toToolSet([entry(async () => ({ text: "" }))], (output) => output)
    expect(Object.keys(tools)).toEqual(["list_notes"])
    expect(tools.list_notes).toMatchObject({ description: "Lists notes.", title: "List notes" })
  })

  it.each([[null], ["notes"], [[1, 2]], [undefined]])(
    "runs a call whose input is %j as one with no arguments",
    async (input) => {
      const run = vi.fn<ChatToolEntry["run"]>(async () => ({ text: "No notes." }))
      await call([entry(run)], input)
      expect(run).toHaveBeenCalledWith({}, { abortSignal: undefined })
    },
  )

  it("takes a result into the conversation through what the step has room for", async () => {
    const admit = vi.fn<Admit>(() => ({ text: "Cut." }))
    const output = await call(
      [entry(async () => ({ text: "Three notes." }), "read")],
      { limit: 3 },
      { admit },
    )
    expect(admit).toHaveBeenCalledWith({ text: "Three notes." }, true)
    expect(output).toEqual({ text: "Cut." })
  })

  it.each([["create"], ["change"]] as const)(
    "says a call may have changed something when its tool does more than read (%s)",
    async (effect) => {
      const admit = vi.fn<Admit>((output) => output)
      await call([entry(async () => ({ text: "Saved." }), effect)], {}, { admit })
      expect(admit).toHaveBeenCalledWith({ text: "Saved." }, false)
    },
  )

  it("has the model read a result's text, as a failure when the tool said so", () => {
    const tools = toToolSet([entry(async () => ({ text: "" }))], (output) => output)
    const toModelOutput = tools.list_notes!.toModelOutput!
    expect(toModelOutput({ output: { text: "No page.", isError: true } } as never)).toEqual({
      type: "error-text",
      value: "No page.",
    })
  })

  describe("a call the user's stop cut short", () => {
    const stopped = () => {
      const abort = new AbortController()
      abort.abort()
      return abort.signal
    }

    it("is answered as stopped when the tool throws for it", async () => {
      const run = async () => {
        throw new DOMException("The request was cut", "AbortError")
      }
      const output = await call([entry(run)], {}, { abortSignal: stopped() })
      expect(output).toEqual({ text: STOPPED_CALL_NOTE, isError: true })
    })

    it("is answered as stopped when the tool took its cut request for a failure of its own", async () => {
      const run = async () => ({ text: "This page cannot be read.", isError: true })
      const output = await call([entry(run)], {}, { abortSignal: stopped() })
      expect(output).toEqual({ text: STOPPED_CALL_NOTE, isError: true })
    })

    it("keeps the result of a call that went through all the same", async () => {
      const run = async () => ({ text: "Saved 1 note." })
      const output = await call([entry(run)], {}, { abortSignal: stopped() })
      expect(output).toEqual({ text: "Saved 1 note." })
    })
  })

  it("lets a tool's own fault through when the turn was not stopped", async () => {
    const run = async () => {
      throw new Error("A bug")
    }
    await expect(call([entry(run)], {})).rejects.toThrow("A bug")
  })
})
