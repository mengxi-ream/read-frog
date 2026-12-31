// @vitest-environment jsdom

import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { ChatActionVersion } from "@/utils/chat/action-version"
import type { ChatUIMessage } from "@/utils/chat/types"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { toastManager } from "@/components/ui/base-ui/toast"
import { configAtom } from "@/utils/atoms/config"
import { toActionDefinition } from "@/utils/chat/action-version"
import { CONFIG_SYNC_LOCKED_ITEM } from "@/utils/config-sync/locked"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { ChatMessages } from "../chat-messages"

vi.mock("@/utils/message", () => ({ sendMessage: vi.fn<() => Promise<void>>(async () => {}) }))
// The answer in the action's look: a shadow root, checked in a browser.
vi.mock("@/components/layout-host/custom-action-layout-view", () => ({
  CustomActionLayoutView: () => null,
}))

const SAVE = "sidePanel.chat.actionVersion.save"
const UNDO = "sidePanel.chat.actionVersion.undo"
const REGENERATE = "action.regenerate"

const explain: SelectionToolbarCustomAction = {
  id: "explain",
  name: "Explain",
  icon: "tabler:star",
  enabled: true,
  providerId: "p1",
  systemPrompt: "Explain the text.",
  prompt: "{{selection}}",
  outputSchema: [{ id: "a", name: "Explanation", type: "string", description: "What it means." }],
}

const versionOf = (id: string, systemPrompt: string): ChatActionVersion => ({
  id,
  action: { ...toActionDefinition(explain), systemPrompt },
  from: explain,
  providerId: "p1",
  example: { selection: "frog", targetCode: "en", answer: { Explanation: "An animal." } },
})

const answer = (id: string, version: ChatActionVersion): ChatUIMessage => ({
  id,
  role: "assistant",
  metadata: { turn: { status: "done" } },
  parts: [
    {
      type: "dynamic-tool",
      toolName: "draft_action",
      toolCallId: `call-${id}`,
      state: "output-available",
      input: {},
      output: { text: "A version was made.", version },
    },
    { type: "text", text: "It is shorter now.", state: "done" },
  ],
})

const question = (id: string): ChatUIMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text: "Shorter, please" }],
})

const button = (name: string) => screen.queryByRole("button", { name })
const savedPrompt = async () =>
  (await storage.getItem<Config>("local:config"))!.selectionToolbar.customActions[0]!.systemPrompt

async function renderChat(messages: ChatUIMessage[], action = explain) {
  const config = structuredClone(DEFAULT_CONFIG)
  config.selectionToolbar.customActions = [action]
  await storage.setItem("local:config", config)
  const store = createStore()
  store.set(configAtom, config)
  const onRegenerate = vi.fn<() => void>()
  render(
    <Provider store={store}>
      <ChatMessages
        messages={messages}
        status="ready"
        failure={null}
        onRetry={vi.fn<() => void>()}
        onRegenerate={onRegenerate}
        onAnswer={vi.fn<() => void>()}
      />
    </Provider>,
  )
  return { onRegenerate }
}

beforeEach(() => fakeBrowser.reset())

describe("the card of a version of an AI action", () => {
  it("saves it with one press and takes it back with another, and a double click only saves", async () => {
    await renderChat([question("u1"), answer("a1", versionOf("v1", "Explain briefly."))])
    // The answer can be written again while nothing of it is in use.
    expect(button(REGENERATE)).toBeInTheDocument()
    expect(button(UNDO)).toBeNull()

    fireEvent.click(button(SAVE)!, { detail: 1 })
    const undo = await screen.findByRole("button", { name: UNDO })
    fireEvent.click(undo, { detail: 2 })
    await waitFor(async () => expect(await savedPrompt()).toBe("Explain briefly."))
    // Written again, the answer would take its Undo along.
    expect(button(REGENERATE)).toBeNull()

    fireEvent.click(undo, { detail: 1 })
    await waitFor(async () => expect(await savedPrompt()).toBe("Explain the text."))
    expect(button(SAVE)).toBeInTheDocument()
    expect(button(REGENERATE)).toBeInTheDocument()
  })

  it("leaves one card to decide about, and an earlier version within reach", async () => {
    await renderChat([
      question("u1"),
      answer("a1", versionOf("v1", "Explain briefly.")),
      question("u2"),
      answer("a2", versionOf("v2", "Explain in a word.")),
    ])
    expect(screen.getAllByRole("button", { name: SAVE })).toHaveLength(1)

    fireEvent.click(button("Explain sidePanel.chat.actionVersion.label.earlier")!)
    fireEvent.click(screen.getAllByRole("button", { name: SAVE })[0]!)
    await waitFor(async () => expect(await savedPrompt()).toBe("Explain briefly."))
  })

  it("does not save over a change made on the options page since: it offers to try again", async () => {
    const { onRegenerate } = await renderChat(
      [question("u1"), answer("a1", versionOf("v1", "Explain briefly."))],
      { ...explain, systemPrompt: "Edited on the options page." },
    )
    expect(button(SAVE)).toBeNull()
    fireEvent.click(button("sidePanel.chat.retry")!)
    expect(onRegenerate).toHaveBeenCalledOnce()
  })

  it("offers nothing to press for an action that needs a newer version of Read Frog", async () => {
    await storage.setItem(CONFIG_SYNC_LOCKED_ITEM, ["ai_action/explain"])
    await renderChat([question("u1"), answer("a1", versionOf("v1", "Explain briefly."))])
    expect(await screen.findByText("configSync.lockedDescription")).toBeInTheDocument()
    expect(button(SAVE)).toBeNull()
  })

  it("says so when the settings could not be written, and can be pressed again", async () => {
    const add = vi.spyOn(toastManager, "add")
    await renderChat([question("u1"), answer("a1", versionOf("v1", "Explain briefly."))])
    const write = vi.spyOn(storage, "setItems").mockRejectedValue(new Error("disk full"))

    fireEvent.click(button(SAVE)!)
    await waitFor(() =>
      expect(add).toHaveBeenCalledWith(
        expect.objectContaining({ title: "sidePanel.chat.actionVersion.failed" }),
      ),
    )
    write.mockRestore()
    add.mockRestore()

    fireEvent.click(await screen.findByRole("button", { name: SAVE }))
    await waitFor(async () => expect(await savedPrompt()).toBe("Explain briefly."))
  })
})
