import { describe, expect, it, vi } from "vitest"
import { listChatTools } from "../tool-permissions"

vi.mock("../notebook-tools", () => ({
  listNotebookTools: vi.fn<() => Promise<unknown[] | null>>(async () => [
    {
      name: "delete_notes",
      title: "Delete notes",
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
  ]),
}))

describe("listChatTools", () => {
  it("lists the tools that reach the web and those for the AI actions with the page's and the notebooks', each by what it does", async () => {
    const { tools } = await listChatTools()

    expect(tools.filter((tool) => tool.source === "web")).toEqual([
      { name: "web_search", effect: "read", source: "web" },
      { name: "read_url", effect: "read", source: "web" },
    ])
    expect(tools.filter((tool) => tool.source === "action")).toEqual([
      { name: "read_actions", effect: "read", source: "action" },
      { name: "draft_action", effect: "create", source: "action" },
    ])
    expect(tools.map((tool) => tool.name)).toEqual([
      "read_page",
      "read_transcript",
      "web_search",
      "read_url",
      "read_actions",
      "draft_action",
      "delete_notes",
    ])
  })
})
