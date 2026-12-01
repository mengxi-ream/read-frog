// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { atom, createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import PdfViewerButton, { OPENING_FALLBACK_MS } from ".."
import { handOffThisPdf, openInReader } from "../hand-off"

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
  openInReader: vi.fn<(handoffId: string) => void>(),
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

const openButton = () => screen.getByRole("button", { name: "pdfViewerButton.open" })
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
  vi.mocked(openInReader).mockReset()
})

describe("PdfViewerButton", () => {
  it("shows over the browser's own PDF viewer", () => {
    renderButton()
    expect(openButton()).toBeInTheDocument()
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

  it("says what the reader offers below the button, right-aligned, on focus", async () => {
    renderButton()

    fireEvent.focus(openButton())
    await waitFor(() => {
      expect(openHint()).toHaveTextContent("pdfViewerButton.readerHint")
      expect(openHint()).toHaveAttribute("data-side", "bottom")
      expect(openHint()).toHaveAttribute("data-align", "end")
      expect(openHint()).toHaveClass("pointer-events-none")
    })

    fireEvent.blur(openButton())
    await waitFor(() => expect(openHint()).toBeNull())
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

    fireEvent.click(openButton())
    const busy = await screen.findByRole("button", { name: "pdfViewerButton.opening" })
    expect(busy).toHaveAttribute("aria-busy", "true")
    expect(screen.queryByRole("button", { name: "pdfViewerButton.hide" })).toBeNull()

    // A second click while it is opening does nothing, and it shows no hint.
    fireEvent.click(busy)
    expect(handOffThisPdf).toHaveBeenCalledTimes(1)
    fireEvent.focus(busy)
    await act(async () => {})
    expect(openHint()).toBeNull()

    await act(async () => finish({ ok: true, handoffId: "handoff-1" }))
    expect(openInReader).toHaveBeenCalledWith("handoff-1")
  })

  it("works again when the tab never got to the reader", async () => {
    vi.mocked(handOffThisPdf).mockResolvedValue({ ok: true, handoffId: "handoff-1" })
    renderButton()
    vi.useFakeTimers({ toFake: ["setTimeout"] })

    await act(async () => fireEvent.click(openButton()))
    expect(openInReader).toHaveBeenCalledWith("handoff-1")

    // The user stopped the move to the reader, so this page is still here.
    await act(async () => vi.advanceTimersByTime(OPENING_FALLBACK_MS - 1))
    expect(screen.getByRole("button", { name: "pdfViewerButton.opening" })).toBeInTheDocument()
    await act(async () => vi.advanceTimersByTime(1))
    expect(openButton()).not.toHaveAttribute("aria-busy", "true")
    expect(screen.getByRole("button", { name: "pdfViewerButton.hide" })).toBeInTheDocument()

    vi.mocked(handOffThisPdf).mockResolvedValue({ ok: true, handoffId: "handoff-2" })
    await act(async () => fireEvent.click(openButton()))
    expect(handOffThisPdf).toHaveBeenCalledTimes(2)
    expect(openInReader).toHaveBeenLastCalledWith("handoff-2")
  })

  it("keeps the user on the PDF with a way to open it by hand when it can't be handed off", async () => {
    vi.mocked(handOffThisPdf).mockResolvedValue({ ok: false, reason: "not_pdf" })
    renderButton()

    fireEvent.click(openButton())

    await waitFor(() => expect(toastAddMock).toHaveBeenCalledTimes(1))
    expect(openInReader).not.toHaveBeenCalled()
    expect(openButton()).toBeInTheDocument()
    const toast = toastAddMock.mock.calls[0]![0]
    expect(toast).toMatchObject({ type: "error" })
    expect(toast.positionerProps.anchor).toBe(openButton())

    render(toast.title)
    expect(screen.getByText(/pdfViewerButton\.failed/)).toBeInTheDocument()
    const link = screen.getByRole("link", { name: "pdfViewerButton.openReader" })
    expect(link).toHaveAttribute("href", "https://www.readfrog.app/pdf-reader")
    expect(link).toHaveAttribute("target", "_blank")
  })

  it("says when the PDF is too large to hand off", async () => {
    vi.mocked(handOffThisPdf).mockResolvedValue({ ok: false, reason: "too_large" })
    renderButton()

    fireEvent.click(openButton())

    await waitFor(() => expect(toastAddMock).toHaveBeenCalledTimes(1))
    render(toastAddMock.mock.calls[0]![0].title)
    expect(screen.getByText(/pdfViewerButton\.tooLarge/)).toBeInTheDocument()
  })
})
