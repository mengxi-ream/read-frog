// @vitest-environment jsdom
import { render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import App from "../app"
import { popupHost, setPopupHost } from "../host"

const state = vi.hoisted(() => ({ sessionPending: false }))

vi.mock("@/hooks/use-feature-on", () => ({
  useFeatureOn: () => true,
}))
vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))
vi.mock("@/utils/auth/auth-client", () => ({
  authClient: { useSession: () => ({ isPending: state.sessionPending }) },
}))
vi.mock("@/utils/navigation", () => ({ openOptionsPage: vi.fn<() => Promise<void>>() }))

// The header is what is under test: everything in it is a stub that says what it is.
function stub(testId: string) {
  return () => <div data-testid={testId} />
}
vi.mock("@/components/user-account-menu", () => ({ UserAccountMenuPopup: stub("account") }))
vi.mock("../components/translation-hub-button", () => ({
  TranslationHubButton: stub("translation-hub"),
}))
vi.mock("../components/usage-ring", () => ({ UsageRing: stub("usage-ring") }))
vi.mock("../components/simple-mode-button", () => ({ SimpleModeButton: stub("simple-mode") }))

vi.mock("@/components/config-sync/config-sync-notices", () => ({
  ConfigSyncNotices: () => null,
  ConfigSyncOnOpen: () => null,
}))
vi.mock("../components/ai-smart-context", () => ({ AISmartContext: stub("ai-smart-context") }))
vi.mock("../components/language-options-selector", () => ({ default: stub("languages") }))
vi.mock("../components/live-captions-control", () => ({
  LiveCaptionsControl: stub("live-captions"),
}))
vi.mock("../components/more-menu", () => ({ MoreMenu: () => null }))
vi.mock("../components/popup-tiles", () => ({ PopupTiles: stub("tiles") }))
vi.mock("../components/providers-field", () => ({ default: stub("providers") }))
vi.mock("../components/store-review-prompt", () => ({ StoreReviewPrompt: () => null }))
vi.mock("../components/translate-button", () => ({ default: stub("translate") }))
vi.mock("../components/translation-mode-selector", () => ({ default: stub("mode") }))

/** The header's right-hand buttons, left to right. */
function headerButtons() {
  return [...screen.getByTestId("usage-ring").parentElement!.children].map((el) =>
    el.getAttribute("data-testid"),
  )
}

beforeEach(() => {
  state.sessionPending = false
})

describe("popup header", () => {
  it("holds the Translation Hub button back until the session is read, then keeps it", () => {
    state.sessionPending = true
    const { rerender } = render(<App />)
    // The real ring mounts when the session is read; a hub shown before it would jump left.
    expect(screen.queryByTestId("translation-hub")).not.toBeInTheDocument()

    state.sessionPending = false
    rerender(<App />)
    expect(headerButtons()).toEqual(["translation-hub", "usage-ring", "simple-mode"])

    // Fetching a signed-out session again makes it pending again; the header stays as it is.
    state.sessionPending = true
    rerender(<App />)
    expect(headerButtons()).toEqual(["translation-hub", "usage-ring", "simple-mode"])
  })
})

describe("live captions in the popup", () => {
  const toolbar = popupHost()
  afterEach(() => setPopupHost(toolbar))

  it("shows them in the toolbar's popup only, where the browser allows a capture", () => {
    const { unmount } = render(<App />)
    expect(screen.getByTestId("live-captions")).toBeInTheDocument()
    unmount()

    setPopupHost({ ...toolbar, kind: "page" })
    render(<App />)
    expect(screen.queryByTestId("live-captions")).not.toBeInTheDocument()
  })
})
