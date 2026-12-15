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

/** The row of a tool, by the name the page gives it. */
const row = async (title: string) =>
  (await screen.findByText(title)).closest("div.relative") as HTMLElement

beforeEach(() => {
  mocks.catalog = CATALOG
  mocks.chat = { providerId: "p1", toolPermissions: {} }
  mocks.writeChat.mockClear()
})

describe("ChatPage", () => {
  it("lists every tool under what it does and the default of that, each set as the user chose or by default", async () => {
    mocks.chat.toolPermissions = { list_notes: "off" }
    renderPage()

    const groups = (await screen.findAllByRole("heading", { level: 3 }))
      .map((heading) => heading.textContent)
      .filter((text) => text?.startsWith("options.chat.tools.effect."))
    expect(groups).toEqual([
      "options.chat.tools.effect.change · options.chat.tools.defaultIs(options.chat.tools.permission.ask)",
      "options.chat.tools.effect.create · options.chat.tools.defaultIs(options.chat.tools.permission.allow)",
      "options.chat.tools.effect.read · options.chat.tools.defaultIs(options.chat.tools.permission.allow)",
    ])
    const valueOf = async (title: string) =>
      within(await row(title)).getByRole("tab", { selected: true }).textContent
    expect(await valueOf("sidePanel.chat.tools.notebook.deleteNotes")).toBe(
      "options.chat.tools.permission.ask",
    )
    expect(await valueOf("sidePanel.chat.tools.notebook.createNotes")).toBe(
      "options.chat.tools.permission.allow",
    )
    expect(await valueOf("sidePanel.chat.tools.notebook.listNotes")).toBe(
      "options.chat.tools.permission.off",
    )
    expect(await valueOf("sidePanel.chat.tools.page.readPage")).toBe(
      "options.chat.tools.permission.allow",
    )
  })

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

  it("names the tools that reach the web by their own names, with the other tools that only read", async () => {
    mocks.catalog = {
      tools: [
        CATALOG.tools[0]!,
        { name: "web_search", effect: "read", source: "web" },
        { name: "read_url", effect: "read", source: "web" },
      ],
      notebooksUnreachable: false,
    }
    renderPage()

    const valueOf = async (title: string) =>
      within(await row(title)).getByRole("tab", { selected: true }).textContent
    for (const title of [
      "sidePanel.chat.tools.web.webSearch",
      "sidePanel.chat.tools.web.readUrl",
    ]) {
      expect(await valueOf(title)).toBe("options.chat.tools.permission.allow")
    }
    expect(
      screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent),
    ).toEqual([
      "options.chat.tools.effect.read · options.chat.tools.defaultIs(options.chat.tools.permission.allow)",
      "sidePanel.chat.tools.page.readPage",
      "sidePanel.chat.tools.web.webSearch",
      "sidePanel.chat.tools.web.readUrl",
    ])
    // They are not the notebook's, so a user signed out is still told why those are missing.
    expect(await screen.findByText("options.chat.tools.signedOut")).toBeInTheDocument()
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
