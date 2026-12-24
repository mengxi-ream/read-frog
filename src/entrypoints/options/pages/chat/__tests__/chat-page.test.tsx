// @vitest-environment jsdom
import type { ChatToolCatalog } from "@/utils/chat/types"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ChatPage } from ".."

const mocks = vi.hoisted(() => ({
  catalog: null as unknown,
  chat: { providerId: "p1", toolPermissions: {} },
  writeChat: vi.fn<(update: unknown) => Promise<void>>(async () => {}),
}))

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string, args?: unknown[]) => (args ? `${key}(${args.join(",")})` : key) },
}))

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(type: string) => Promise<unknown>>(async () => mocks.catalog),
}))

vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await import("jotai")
  return {
    configFieldsAtomMap: {
      chat: atom(
        () => mocks.chat,
        async (_get, _set, update: unknown) => await mocks.writeChat(update),
      ),
    },
  }
})

// The preview is a picture; this test is about the tools under it.
vi.mock("../chat-preview", () => ({ ChatPreview: () => null }))

const CATALOG: ChatToolCatalog = {
  tools: [
    { name: "read_page", effect: "read", source: "page" },
    { name: "list_notes", title: "List notes", effect: "read", source: "notebook" },
    { name: "create_notes", title: "Create notes", effect: "create", source: "notebook" },
    { name: "delete_notes", title: "Delete notes", effect: "change", source: "notebook" },
  ],
  notebooksUnreachable: false,
}

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ChatPage />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mocks.catalog = CATALOG
  mocks.chat = { providerId: "p1", toolPermissions: {} }
  mocks.writeChat.mockClear()
})

describe("ChatPage", () => {
  it("saves what the user picks for a tool with one click, beside their other choices", async () => {
    mocks.chat.toolPermissions = { list_notes: "off" }
    renderPage()

    const choices = within(
      await screen.findByRole("tablist", { name: "sidePanel.chat.tools.notebook.deleteNotes" }),
    ).getAllByRole("tab")
    expect(choices.map((choice) => choice.textContent)).toEqual([
      "options.chat.tools.permission.allow",
      "options.chat.tools.permission.ask",
      "options.chat.tools.permission.off",
    ])
    fireEvent.click(choices[0]!)

    const update = mocks.writeChat.mock.calls[0]![0] as (chat: unknown) => unknown
    expect(update(mocks.chat)).toEqual({
      toolPermissions: { list_notes: "off", delete_notes: "allow" },
    })
  })

  it("says why no notebook tool is listed", async () => {
    mocks.catalog = { tools: [CATALOG.tools[0]!], notebooksUnreachable: true }
    const { unmount } = renderPage()
    expect(await screen.findByText("options.chat.tools.unreachable")).toBeInTheDocument()
    unmount()

    mocks.catalog = { tools: [CATALOG.tools[0]!], notebooksUnreachable: false }
    renderPage()
    expect(await screen.findByText("options.chat.tools.signedOut")).toBeInTheDocument()
  })
})
