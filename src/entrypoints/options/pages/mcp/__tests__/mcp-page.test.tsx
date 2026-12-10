// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CHATGPT_DIRECTORY_URL, CLAUDE_DIRECTORY_URL } from "@/utils/constants/mcp"
import { McpPage } from ".."

vi.mock("@/env", () => ({
  env: {
    WXT_API_URL: "https://api.readfrog.app",
    WXT_WEBSITE_URL: "https://www.readfrog.app",
  },
}))

vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, args?: unknown[]) =>
      key === "options.mcp.prompts.grantSeparator"
        ? " + "
        : args
          ? `${key}(${args.join(",")})`
          : key,
  },
}))

vi.mock("@/components/providers/theme-provider", () => ({
  useTheme: () => ({ theme: "light" }),
}))

// The preview is a picture; this test is about the rows under it.
vi.mock("../mcp-preview", () => ({ McpPreview: () => null }))

const writeText = vi.fn<(text: string) => Promise<void>>()

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined)
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
})

describe("McpPage", () => {
  it("connects ChatGPT and Claude through their directories", () => {
    render(<McpPage />)

    expect(
      screen.getByRole("link", { name: "options.mcp.connect.chatgpt.action" }),
    ).toHaveAttribute("href", CHATGPT_DIRECTORY_URL)
    expect(screen.getByRole("link", { name: "options.mcp.connect.claude.action" })).toHaveAttribute(
      "href",
      CLAUDE_DIRECTORY_URL,
    )
  })

  it("gives other clients the server address, and copies it", async () => {
    render(<McpPage />)

    const field = screen.getByRole("textbox", { name: "options.mcp.connect.other.serverUrl" })
    expect(field).toHaveValue("https://api.readfrog.app/api/mcp")

    fireEvent.click(field.parentElement!.querySelector("button")!)
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://api.readfrog.app/api/mcp"))
  })

  it("selects the whole address on focus, and keeps it through the click that focused it", () => {
    render(<McpPage />)
    const field = screen.getByRole<HTMLInputElement>("textbox", {
      name: "options.mcp.connect.other.serverUrl",
    })

    // Safari collapses the selection when the focusing click ends, unless that mouseup is cancelled.
    expect(fireEvent.mouseDown(field)).toBe(true)
    field.focus()
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length])
    expect(fireEvent.mouseUp(field)).toBe(false)

    // Once focused, clicks are left alone so they can place the caret.
    fireEvent.mouseDown(field)
    expect(fireEvent.mouseUp(field)).toBe(true)
  })

  it("copies a prompt as it is written, and lists every permission it needs", async () => {
    render(<McpPage />)

    // Saving picks the notebase by name and learns its fields with list_notebases and
    // get_notebase_schema, which need notebases:read; notes:write doesn't cover them.
    expect(
      screen.getByText(
        "options.mcp.prompts.needs(options.mcp.prompts.grants.notebasesRead + options.mcp.prompts.grants.notesWrite)",
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText("options.mcp.prompts.needs(options.mcp.prompts.grants.notesRead)"),
    ).toBeInTheDocument()

    const row = screen.getByText("options.mcp.prompts.quiz").closest("[data-slot=item]")!
    fireEvent.click(row.querySelector("button")!)
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("options.mcp.prompts.quiz"))
  })

  it("leaves managing connections to the website", () => {
    render(<McpPage />)

    expect(screen.getByRole("link", { name: "options.mcp.manage.open" })).toHaveAttribute(
      "href",
      "https://www.readfrog.app/mcp",
    )
  })
})
