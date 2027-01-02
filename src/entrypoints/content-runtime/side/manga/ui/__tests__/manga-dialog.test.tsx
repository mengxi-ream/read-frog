// @vitest-environment jsdom
import type { MangaDialog as MangaDialogState } from "../../controller"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { MangaDialog } from "../manga-dialog"

const { sendMessageMock, state } = vi.hoisted(() => {
  const snapshot: { dialog: unknown; locale: string } = { dialog: null, locale: "en" }
  return { sendMessageMock: vi.fn<(type: string, data?: unknown) => void>(), state: snapshot }
})

vi.mock("@/utils/message", () => ({ sendMessage: sendMessageMock }))
vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string, values: string[] = []) => [key, ...values].join("|") },
  getUiLocale: () => state.locale,
}))
vi.mock("../../../main", () => ({ shadowWrapper: null }))
vi.mock("../../controller", () => ({ getMangaController: () => ({ closeDialog: () => {} }) }))
vi.mock("../use-manga", () => ({ useMangaSnapshot: () => state }))

afterEach(() => {
  sendMessageMock.mockReset()
  state.locale = "en"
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

describe("what a reader out of pages is told", () => {
  // Noon: at midnight UTC it is still December 31 west of Greenwich. From UTC+12 on, noon is
  // January 2 already.
  const resetAt = "2027-01-01T12:00:00.000Z"
  const quota = (plan: "free" | "pro", limitPages: number, at: string | null = resetAt) =>
    ({ kind: "quota", plan, limitPages, resetAt: at, short: null }) satisfies MangaDialogState

  it.each([
    [resetAt, "manga.dialog.free.resetsOn|20|January 1"],
    [null, undefined],
  ])("says when Free's pages come back, if the server does: %s", async (at, line) => {
    state.dialog = quota("free", 20, at)
    render(<MangaDialog />)
    await screen.findByRole("dialog")
    expect(screen.queryByText(/resetsOn/)?.textContent).toBe(line)
  })

  it.each([
    ["en", quota("free", 20), "manga.dialog.offer|Pro|1,200"],
    ["en", quota("pro", 1200), "manga.dialog.paid.title|1,200"],
    ["en", quota("pro", 1200), "manga.dialog.offer|Ultra|3,500"],
    // "3,500" is 3.5 in Azerbaijani, and what Chrome writes for it.
    ["az", quota("pro", 1200), "manga.dialog.offer|Ultra|3 500"],
  ] as const)("says in %s how many pages the plans have", async (locale, dialog, text) => {
    state.locale = locale
    state.dialog = dialog
    render(<MangaDialog />)
    expect(await screen.findByText(text)).toBeInTheDocument()
  })
})
