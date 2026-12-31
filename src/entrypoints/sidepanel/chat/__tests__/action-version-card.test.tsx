// @vitest-environment jsdom

import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { ChatActionVersion } from "@/utils/chat/action-version"
import type { ChatUIMessage } from "@/utils/chat/types"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { toastManager } from "@/components/ui/base-ui/toast"
import { configAtom } from "@/utils/atoms/config"
import { toActionDefinition } from "@/utils/chat/action-version"
import { CONFIG_SYNC_LOCKED_ITEM } from "@/utils/config-sync/locked"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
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

const answer = (id: string, ...versions: ChatActionVersion[]): ChatUIMessage => ({
  id,
  role: "assistant",
  metadata: { turn: { status: "done" } },
  parts: [
    ...versions.map((version) => ({
      type: "dynamic-tool" as const,
      toolName: "draft_action",
      toolCallId: `call-${version.id}`,
      state: "output-available" as const,
      input: {},
      output: { text: "A version was made.", version },
    })),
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

async function renderChat(
  messages: ChatUIMessage[],
  action = explain,
  toolbar: Partial<Config["selectionToolbar"]> = {},
) {
  const config = structuredClone(DEFAULT_CONFIG)
  Object.assign(config.selectionToolbar, { customActions: [action] }, toolbar)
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

  it("keeps within reach what undoes a version saved while its answer went on to try another", async () => {
    const first = versionOf("v1", "Explain briefly.")
    const second = {
      ...versionOf("v2", "Explain in a word."),
      from: { ...explain, ...first.action },
    }
    await renderChat([question("u1"), answer("a1", first, second)], second.from)
    expect(button(SAVE)).toBeInTheDocument()

    fireEvent.click(button("Explain sidePanel.chat.actionVersion.label.saved")!)
    fireEvent.click(button(UNDO)!)
    await waitFor(async () => expect(await savedPrompt()).toBe(explain.systemPrompt))
    // A try that is not saved, which the answer did not end up with.
    await waitFor(() => expect(button(UNDO)).toBeNull())
    expect(screen.getAllByRole("button", { name: SAVE })).toHaveLength(1)
  })

  it("is there once for a version an answer left and came back to", async () => {
    const first = versionOf("v1", "Explain briefly.")
    const second = versionOf("v2", "Explain in a word.")
    const again = versionOf("v3", "Explain briefly.")
    await renderChat([question("u1"), answer("a1", first, second, again)])
    fireEvent.click(button(SAVE)!)
    await waitFor(async () => expect(await savedPrompt()).toBe("Explain briefly."))
    expect(screen.getAllByRole("button", { name: UNDO })).toHaveLength(1)
    expect(button("Explain sidePanel.chat.actionVersion.label.saved")).toBeNull()
  })

  it("says what saving an earlier version would change of the later one that is saved", async () => {
    const example = { id: "c", name: "Example", type: "string", description: "One." } as const
    const first = versionOf("v1", "Explain briefly.")
    const second: ChatActionVersion = {
      ...first,
      id: "v2",
      action: { ...first.action, outputSchema: [...explain.outputSchema, example] },
    }
    await renderChat([question("u1"), answer("a1", first), question("u2"), answer("a2", second)], {
      ...explain,
      ...second.action,
      // Linked to a column since it was saved.
      notebaseConnection: {
        notebaseId: "notebook",
        notebaseNameSnapshot: "Words",
        connectedAccount: { id: "user", name: "Reader", email: "reader@example.com", image: null },
        mappings: [
          {
            id: "link",
            localFieldId: "c",
            notebaseColumnId: "column",
            notebaseColumnNameSnapshot: "Example",
          },
        ],
      },
    })
    fireEvent.click(button("Explain sidePanel.chat.actionVersion.label.earlier")!)
    const changes = screen.getByText("sidePanel.chat.actionVersion.kind.removed").closest("dl")
    expect(changes).toHaveTextContent(/^sidePanel\.chat\.actionVersion\.kind\.removedExample$/)
    expect(screen.getByText("sidePanel.chat.actionVersion.unlinked")).toBeInTheDocument()
  })

  it("says that notes lose the word MaiMemo saves, when the version has no such part", async () => {
    const word = { id: "w", name: "Word", type: "string", description: "The word." } as const
    const withWord: SelectionToolbarCustomAction = {
      ...explain,
      outputSchema: [word, ...explain.outputSchema],
      maimemo: { enabled: true, notepadId: "pad", notepadTitle: "Words", wordFieldId: "w" },
    }
    const without = { ...versionOf("v1", explain.systemPrompt), from: withWord }
    await renderChat([question("u1"), answer("a1", without)], withWord)
    expect(screen.getByText("sidePanel.chat.actionVersion.unlinked")).toBeInTheDocument()
  })

  it("has nothing to press for a version that is what the settings have", async () => {
    await renderChat([
      question("u1"),
      answer("a1", versionOf("v1", "Explain briefly.")),
      question("u2"),
      answer("a2", versionOf("v2", explain.systemPrompt)),
    ])
    expect(screen.getByText("sidePanel.chat.actionVersion.label.unchanged")).toBeInTheDocument()
    expect(button(SAVE)).toBeNull()
    expect(button(UNDO)).toBeNull()
    // No Undo would be lost with the answer.
    expect(button(REGENERATE)).toBeInTheDocument()
  })

  it("says where to find the action once it is saved: on the toolbar, or in its menu, unless it is hidden", async () => {
    const messages = [question("u1"), answer("a1", versionOf("v1", "Explain briefly."))]
    await renderChat(messages, explain, { unpinned: ["explain"] })
    fireEvent.click(button(SAVE)!)
    expect(await screen.findByText("sidePanel.chat.actionVersion.useFromMenu")).toBeInTheDocument()
    cleanup()

    await renderChat(messages, explain, { unpinned: [] })
    fireEvent.click(button(SAVE)!)
    expect(await screen.findByText("sidePanel.chat.actionVersion.use")).toBeInTheDocument()
    cleanup()

    await renderChat(messages, explain, { unpinned: [], visible: false })
    fireEvent.click(button(SAVE)!)
    expect(await screen.findByRole("button", { name: UNDO })).toBeInTheDocument()
    expect(screen.queryByText("sidePanel.chat.actionVersion.use")).toBeNull()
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

  it("can save a further change of a copy whose original needs a newer version, but not undo the copy", async () => {
    await storage.setItem(CONFIG_SYNC_LOCKED_ITEM, [`ai_action/${BUILT_IN_DICTIONARY_ACTION_ID}`])
    const copy = { replaces: BUILT_IN_DICTIONARY_ACTION_ID } as const
    const original = getBuiltInDictionaryAction(DEFAULT_CONFIG.selectionToolbar)
    await renderChat([
      question("u1"),
      answer("a1", { ...versionOf("v1", explain.systemPrompt), ...copy, from: original }),
      question("u2"),
      answer("a2", { ...versionOf("v2", "Explain briefly."), ...copy }),
    ])
    fireEvent.click(button("Explain sidePanel.chat.actionVersion.label.saved")!)
    expect(await screen.findByText("configSync.lockedDescription")).toBeInTheDocument()
    expect(button(UNDO)).toBeNull()
    expect(button(SAVE)).toBeInTheDocument()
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
