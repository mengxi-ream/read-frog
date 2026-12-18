// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { atom, createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import PdfViewerButton, { OPENING_FALLBACK_MS } from ".."
import { handOffThisPdf, openHandoff } from "../hand-off"

const toastAddMock = vi.fn<(...args: any[]) => any>()
const toastCloseMock = vi.fn<(...args: any[]) => any>()

vi.mock("#imports", () => ({
  browser: { runtime: { getURL: (path = "") => `chrome-extension://test-extension${path}` } },
  i18n: { t: (key: string) => key },
}))

vi.mock("@/utils/atoms/config", async () => {
  const { DEFAULT_CONFIG } = await import("@/utils/constants/config")
  return { configAtom: atom<Config>(DEFAULT_CONFIG) }
})

vi.mock("@/utils/message", () => ({ sendMessage: vi.fn<(...args: any[]) => any>() }))

vi.mock("@/components/ui/base-ui/toast", () => ({
  anchoredToastManager: {
    add: (...args: unknown[]) => toastAddMock(...args),
    close: (...args: unknown[]) => toastCloseMock(...args),
  },
}))

vi.mock("../../../main", () => ({
  shadowWrapper: document.body,
}))

vi.mock("../hand-off", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../hand-off")>()),
  handOffThisPdf: vi.fn<(...args: any[]) => any>(),
  openHandoff: vi.fn<(target: string, handoffId: string) => void>(),
}))

function renderButton(viewerButton = true) {
  const store = createStore()
  const config = store.get(configAtom)
  store.set(configAtom, { ...config, pdf: { viewerButton } })
  return render(
    <Provider store={store}>
      <PdfViewerButton />
    </Provider>,
  )
}

const translateButton = () => screen.getByRole("button", { name: "pdfViewerButton.translate" })
const readButton = () => screen.getByRole("button", { name: "pdfViewerButton.read" })
const openHint = () =>
  document.querySelector<HTMLElement>('[data-slot="tooltip-content"][data-open]')

beforeEach(() => {
  // What Chrome and Edge give the top frame of their PDF viewer.
  Object.defineProperty(document, "contentType", { configurable: true, value: "application/pdf" })
})

afterEach(() => {
  vi.useRealTimers()
  Reflect.deleteProperty(document, "contentType")
  vi.restoreAllMocks()
  vi.mocked(handOffThisPdf).mockReset()
  toastAddMock.mockReset()
  toastCloseMock.mockReset()
  vi.mocked(openHandoff).mockReset()
})

describe("PdfViewerButton", () => {
  it("shows Translate and Read over the browser's own PDF viewer, as one group", () => {
    renderButton()
    const group = screen.getByRole("group", { name: "name" })
    expect(group).toContainElement(translateButton())
    expect(group).toContainElement(readButton())
  })

  it("stays away from ordinary pages", () => {
    Object.defineProperty(document, "contentType", { configurable: true, value: "text/html" })
    renderButton()
    expect(screen.queryByTestId("pdf-viewer-button")).toBeNull()
  })

  it("stays away when the options page turned it off", () => {
    renderButton(false)
    expect(screen.queryByTestId("pdf-viewer-button")).toBeNull()
  })

  it("says what each page offers below its half, right-aligned, on focus", async () => {
    renderButton()

    for (const [button, hint] of [
      [translateButton(), "pdfViewerButton.translateHint"],
      [readButton(), "pdfViewerButton.readerHint"],
    ] as const) {
      fireEvent.focus(button)
      await waitFor(() => {
        expect(openHint()).toHaveTextContent(hint)
        expect(openHint()).toHaveAttribute("data-side", "bottom")
        expect(openHint()).toHaveAttribute("data-align", "end")
        expect(openHint()).toHaveClass("pointer-events-none")
      })

      fireEvent.blur(button)
      await waitFor(() => expect(openHint()).toBeNull())
    }
  })

  it("hides until reload from its ×", () => {
    renderButton()
    fireEvent.click(screen.getByRole("button", { name: "pdfViewerButton.hide" }))
    expect(screen.queryByTestId("pdf-viewer-button")).toBeNull()
  })

  it("says it is opening, then sends the tab to the reader", async () => {
    let finish!: (value: { ok: true; handoffId: string }) => void
    vi.mocked(handOffThisPdf).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    renderButton()

    fireEvent.click(readButton())
    const busy = await screen.findByRole("button", { name: "pdfViewerButton.opening" })
    expect(busy).toHaveAttribute("aria-busy", "true")
    expect(translateButton()).toHaveAttribute("aria-busy", "false")
    expect(screen.queryByRole("button", { name: "pdfViewerButton.hide" })).toBeNull()

    // A second click on either half while it is opening does nothing, and it shows no hint.
    fireEvent.click(busy)
    fireEvent.click(translateButton())
    expect(handOffThisPdf).toHaveBeenCalledTimes(1)
    expect(handOffThisPdf).toHaveBeenCalledWith("read")
    fireEvent.focus(busy)
    await act(async () => {})
    expect(openHint()).toBeNull()

    await act(async () => finish({ ok: true, handoffId: "handoff-1" }))
    expect(openHandoff).toHaveBeenCalledWith("read", "handoff-1")
  })

  it("sends the tab to PDF translation from Translate", async () => {
    vi.mocked(handOffThisPdf).mockResolvedValue({ ok: true, handoffId: "handoff-1" })
    renderButton()

    await act(async () => fireEvent.click(translateButton()))

    expect(handOffThisPdf).toHaveBeenCalledWith("translate")
    expect(openHandoff).toHaveBeenCalledWith("translate", "handoff-1")
    expect(screen.getByRole("button", { name: "pdfViewerButton.opening" })).toHaveAttribute(
      "aria-busy",
      "true",
    )
    expect(readButton()).toHaveAttribute("aria-busy", "false")
  })

  it("works again when the tab never got to the website", async () => {
    vi.mocked(handOffThisPdf).mockResolvedValue({ ok: true, handoffId: "handoff-1" })
    renderButton()
    vi.useFakeTimers({ toFake: ["setTimeout"] })

    await act(async () => fireEvent.click(readButton()))
    expect(openHandoff).toHaveBeenCalledWith("read", "handoff-1")

    // The user stopped the move to the reader, so this page is still here.
    await act(async () => vi.advanceTimersByTime(OPENING_FALLBACK_MS - 1))
    expect(screen.getByRole("button", { name: "pdfViewerButton.opening" })).toBeInTheDocument()
    await act(async () => vi.advanceTimersByTime(1))
    expect(readButton()).not.toHaveAttribute("aria-busy", "true")
    expect(screen.getByRole("button", { name: "pdfViewerButton.hide" })).toBeInTheDocument()

    vi.mocked(handOffThisPdf).mockResolvedValue({ ok: true, handoffId: "handoff-2" })
    await act(async () => fireEvent.click(translateButton()))
    expect(handOffThisPdf).toHaveBeenCalledTimes(2)
    expect(openHandoff).toHaveBeenLastCalledWith("translate", "handoff-2")
  })

  it("keeps the user on the PDF with a way to open it in the reader by hand", async () => {
    vi.mocked(handOffThisPdf).mockResolvedValue({ ok: false, reason: "not_pdf" })
    renderButton()

    fireEvent.click(readButton())

    await waitFor(() => expect(toastAddMock).toHaveBeenCalledTimes(1))
    expect(openHandoff).not.toHaveBeenCalled()
    expect(readButton()).toBeInTheDocument()
    const toast = toastAddMock.mock.calls[0]![0]
    expect(toast).toMatchObject({ type: "error" })
    expect(toast.positionerProps.anchor).toBe(readButton())

    render(toast.title)
    expect(screen.getByText(/pdfViewerButton\.failed/)).toBeInTheDocument()
    const link = screen.getByRole("link", { name: "pdfViewerButton.openReader" })
    expect(link).toHaveAttribute("href", "https://www.readfrog.app/pdf-reader")
    expect(link).toHaveAttribute("target", "_blank")
  })

  it("keeps the user on the PDF with a way to upload it to PDF translation by hand", async () => {
    vi.mocked(handOffThisPdf).mockResolvedValue({ ok: false, reason: "failed" })
    renderButton()

    fireEvent.click(translateButton())

    await waitFor(() => expect(toastAddMock).toHaveBeenCalledTimes(1))
    expect(openHandoff).not.toHaveBeenCalled()
    const toast = toastAddMock.mock.calls[0]![0]
    expect(toast.positionerProps.anchor).toBe(translateButton())

    render(toast.title)
    expect(screen.getByText(/pdfViewerButton\.translateFailed/)).toBeInTheDocument()
    const link = screen.getByRole("link", { name: "pdfViewerButton.openTranslation" })
    expect(link).toHaveAttribute("href", "https://www.readfrog.app/pdf-translation")
    expect(link).toHaveAttribute("target", "_blank")
  })

  it("says when the PDF is too large for the reader", async () => {
    vi.mocked(handOffThisPdf).mockResolvedValue({ ok: false, reason: "too_large" })
    renderButton()

    fireEvent.click(readButton())

    await waitFor(() => expect(toastAddMock).toHaveBeenCalledTimes(1))
    render(toastAddMock.mock.calls[0]![0].title)
    expect(screen.getByText(/pdfViewerButton\.tooLarge/)).toBeInTheDocument()
  })

  it("says when the PDF is too large to translate, with a way to read it in the reader", async () => {
    vi.mocked(handOffThisPdf).mockResolvedValue({ ok: false, reason: "too_large" })
    renderButton()

    fireEvent.click(translateButton())

    await waitFor(() => expect(toastAddMock).toHaveBeenCalledTimes(1))
    render(toastAddMock.mock.calls[0]![0].title)
    expect(screen.getByText(/pdfViewerButton\.translateTooLarge/)).toBeInTheDocument()
    // PDF translation would turn it away too; the reader takes it at any size from the computer.
    expect(screen.getByRole("link", { name: "pdfViewerButton.openReader" })).toHaveAttribute(
      "href",
      "https://www.readfrog.app/pdf-reader",
    )
  })
})
