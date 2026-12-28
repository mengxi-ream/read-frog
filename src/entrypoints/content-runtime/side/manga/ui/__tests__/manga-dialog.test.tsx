// @vitest-environment jsdom
import type { MangaDialog as MangaDialogState } from "../../controller"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { MangaDialog } from "../manga-dialog"

const { sendMessageMock, state } = vi.hoisted(() => {
  const snapshot: { dialog: unknown } = { dialog: null }
  return { sendMessageMock: vi.fn<(type: string, data?: unknown) => void>(), state: snapshot }
})

vi.mock("@/utils/message", () => ({ sendMessage: sendMessageMock }))
vi.mock("../../../main", () => ({ shadowWrapper: null }))
vi.mock("../../controller", () => ({ getMangaController: () => ({ closeDialog: () => {} }) }))
vi.mock("../use-manga", () => ({ useMangaSnapshot: () => state }))

afterEach(() => {
  sendMessageMock.mockReset()
})

describe("the key that turns the page, pressed as a dialog opens by itself", () => {
  const resetAt = "2027-01-01T00:00:00.000Z"
  it.each([
    ["the login", { kind: "login" }],
    ["the allowance", { kind: "quota", plan: "free", limitPages: 20, resetAt: null, short: null }],
    ["the credit", { kind: "credit", plan: "pro", resetAt, creditPack: true }],
  ] satisfies [string, MangaDialogState][])("opens no page from %s dialog", async (_, dialog) => {
    state.dialog = dialog
    render(<MangaDialog />)
    const popup = await screen.findByRole("dialog")
    await waitFor(() => expect(document.activeElement).toBe(popup))

    // What a browser does with Space or Enter: it clicks a button that has the focus.
    const focused = document.activeElement
    if (focused instanceof HTMLButtonElement) fireEvent.click(focused)
    expect(sendMessageMock).not.toHaveBeenCalled()
  })
})
