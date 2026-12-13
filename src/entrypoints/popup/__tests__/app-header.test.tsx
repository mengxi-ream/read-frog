// @vitest-environment jsdom
import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import App from "../app"

const state = vi.hoisted(() => ({ off: new Set<string>() }))

vi.mock("@/hooks/use-feature-on", () => ({
  useFeatureOn: (id: string) => !state.off.has(id),
}))
vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))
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
vi.mock("../components/ai-smart-context", () => ({ AISmartContext: () => null }))
vi.mock("../components/always-translate", () => ({ AlwaysTranslate: () => null }))
vi.mock("../components/difficult-words-button", () => ({ DifficultWordsButton: () => null }))
vi.mock("../components/language-options-selector", () => ({ default: () => null }))
vi.mock("../components/more-menu", () => ({ MoreMenu: () => null }))
vi.mock("../components/node-translation-hotkey-selector", () => ({ default: () => null }))
vi.mock("../components/providers-field", () => ({ default: () => null }))
vi.mock("../components/site-control-toggle", () => ({ SiteControlToggle: () => null }))
vi.mock("../components/store-review-prompt", () => ({ StoreReviewPrompt: () => null }))
vi.mock("../components/translate-button", () => ({ default: () => null }))
vi.mock("../components/translate-prompt-selector", () => ({ default: () => null }))
vi.mock("../components/translation-mode-selector", () => ({ default: () => null }))

/** The header's right-hand buttons, left to right. */
function headerButtons() {
  return [...screen.getByTestId("usage-ring").parentElement!.children].map((el) =>
    el.getAttribute("data-testid"),
  )
}

beforeEach(() => {
  state.off = new Set()
})

describe("popup header", () => {
  it("has the Translation Hub button, then the usage ring and Simple mode", () => {
    render(<App />)
    expect(headerButtons()).toEqual(["translation-hub", "usage-ring", "simple-mode"])
  })

  it("leaves the Translation Hub button out while simple mode has the hub off", () => {
    state.off = new Set(["translationHub"])
    render(<App />)
    expect(screen.queryByTestId("translation-hub")).not.toBeInTheDocument()
    expect(headerButtons()).toEqual(["usage-ring", "simple-mode"])
  })
})
