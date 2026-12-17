// @vitest-environment jsdom
import type { UsageReading } from "../usage-summary"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { UsageRing } from ".."

const state = vi.hoisted(() => ({
  signedIn: true,
  subtitlesOn: true,
  plan: "pro" as string | null | undefined,
  builtInAi: { state: "remaining", percent: 62 } as UsageReading,
  aiSubtitles: { state: "remaining", percent: 57 } as UsageReading,
  subtitlesEnabled: [] as boolean[],
}))

const openOptionsPage = vi.hoisted(() => vi.fn<(options?: { route?: string }) => Promise<void>>())
const openInNewTab = vi.hoisted(() => vi.fn<(url: string) => Promise<void>>())

vi.mock("@/hooks/use-feature-on", () => ({
  useFeatureOn: (id: string) => (id === "videoSubtitles" ? state.subtitlesOn : true),
}))

vi.mock("@/components/llm-providers/use-hosted-ai-status", () => ({
  useHostedAiStatus: () => ({
    status: undefined,
    isSignedIn: state.signedIn,
    isPending: false,
    isError: false,
  }),
}))

vi.mock("@/components/usage/ai-subtitles-usage", () => ({
  AiSubtitlesUsage: ({ showBuyLink }: { showBuyLink?: boolean }) => (
    <div data-testid="ai-subtitles-usage" data-show-buy-link={String(showBuyLink)} />
  ),
  useAiSubtitlesUsage: ({ enabled }: { enabled: boolean }) => {
    state.subtitlesEnabled.push(enabled)
    return {
      isSignedIn: state.signedIn,
      isSessionPending: false,
      usageQuery: { data: undefined, isPending: false, isError: false },
      status: null,
    }
  },
}))

vi.mock("@/components/usage/built-in-ai-usage", () => ({
  BuiltInAiUsage: ({ showBuyLink }: { showBuyLink?: boolean }) => (
    <div data-testid="built-in-ai-usage" data-show-buy-link={String(showBuyLink)} />
  ),
}))

// The readings are tested on their own; here they are whatever the test sets.
vi.mock("../usage-summary", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../usage-summary")>()),
  readBuiltInAiUsage: () => state.builtInAi,
  readAiSubtitlesUsage: () => state.aiSubtitles,
}))

vi.mock("@/components/user-account-menu/shared", () => ({
  useResolvedAccountPlan: () => state.plan,
}))

vi.mock("@/utils/navigation", () => ({ openOptionsPage, openInNewTab }))

vi.mock("@/utils/error-action", () => ({
  pricingUrl: (entry: string) => `https://readfrog.test/pricing?entry=${entry}`,
}))

vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, args?: unknown[]) => (args ? `${key}:${args.join(",")}` : key),
  },
}))

function renderRing() {
  return render(
    <TooltipProvider>
      <UsageRing />
    </TooltipProvider>,
  )
}

function ringButton() {
  return screen.getByRole("button", { name: "options.usage.title" })
}

function arc(container: HTMLElement) {
  return container.querySelector("[data-slot=usage-ring-arc]")
}

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", NoopResizeObserver)
  document.body.innerHTML = '<div id="root"></div>'
  state.signedIn = true
  state.subtitlesOn = true
  state.plan = "pro"
  state.builtInAi = { state: "remaining", percent: 62 }
  state.aiSubtitles = { state: "remaining", percent: 57 }
  state.subtitlesEnabled = []
  openOptionsPage.mockReset()
  openInNewTab.mockReset()
})

describe("UsageRing", () => {
  it("renders nothing for a guest", () => {
    state.signedIn = false
    const { container } = renderRing()
    expect(container).toBeEmptyDOMElement()
  })

  it("draws the kind of quota closest to running out", () => {
    const { container } = renderRing()
    const circumference = 2 * Math.PI * 7
    expect(arc(container)?.getAttribute("stroke-dasharray")).toBe(
      `${0.57 * circumference} ${circumference}`,
    )
    expect(container.querySelector("[data-slot=usage-ring]")).not.toHaveAttribute("data-near-limit")
  })

  it("turns red at 10% left or less, even with nothing left to draw", () => {
    state.builtInAi = { state: "remaining", percent: 0 }
    const { container } = renderRing()
    expect(container.querySelector("[data-slot=usage-ring]")).toHaveAttribute("data-near-limit")
    expect(arc(container)).toBeNull()
  })

  it("shows only the track until a number arrives", () => {
    state.builtInAi = { state: "pending" }
    state.aiSubtitles = { state: "pending" }
    const { container } = renderRing()
    expect(ringButton()).toBeInTheDocument()
    expect(arc(container)).toBeNull()
  })

  it("lists every kind of quota on hover, as a share left or why there is none", async () => {
    state.aiSubtitles = { state: "upgrade" }
    renderRing()
    fireEvent.mouseEnter(ringButton())
    fireEvent.mouseMove(ringButton())
    expect(await screen.findByText("popup.usage.builtInAi")).toBeInTheDocument()
    expect(screen.getByText("options.apiProviders.builtInAiUsage.remaining:62")).toBeInTheDocument()
    expect(screen.getByText("popup.usage.aiSubtitles")).toBeInTheDocument()
    expect(screen.getByText("popup.usage.needsPro")).toBeInTheDocument()
  })

  it("names the pool a share was read from on hover, when it isn't the plan's own", async () => {
    state.builtInAi = { state: "remaining", percent: 73, pool: "creditPack" }
    state.aiSubtitles = { state: "remaining", percent: 40, pool: "bonus" }
    renderRing()
    fireEvent.mouseEnter(ringButton())
    fireEvent.mouseMove(ringButton())
    expect(
      await screen.findByText(
        "popup.usage.builtInAi · options.apiProviders.builtInAiUsage.creditPack",
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "popup.usage.aiSubtitles · options.videoSubtitles.aiQuota.pools.launchBonus",
      ),
    ).toBeInTheDocument()
  })

  it("opens the usage bars, with a way to the usage page", () => {
    renderRing()
    fireEvent.click(ringButton())
    // The bars only: the packs' buy links stay on the usage page.
    expect(screen.getByTestId("built-in-ai-usage")).toHaveAttribute("data-show-buy-link", "false")
    expect(screen.getByTestId("ai-subtitles-usage")).toHaveAttribute("data-show-buy-link", "false")
    expect(screen.queryByText("options.usage.footer.upgradeAction")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "popup.usage.openUsagePage" }))
    expect(openOptionsPage).toHaveBeenCalledWith({ route: "/usage" })
  })

  it("holds the popup window tall enough for the panel while it is open", () => {
    // jsdom lays nothing out, so the panel measures 0 tall under a ring at 0: what is left is
    // the gap to the ring and the room kept below the panel.
    renderRing()
    const root = document.getElementById("root")!
    expect(root.style.minHeight).toBe("")
    fireEvent.click(ringButton())
    expect(root.style.minHeight).toBe("14px")
  })

  it("offers a free account the upgrade", () => {
    state.plan = "free"
    renderRing()
    fireEvent.click(ringButton())
    fireEvent.click(screen.getByRole("button", { name: "options.usage.footer.upgradeAction" }))
    expect(openInNewTab).toHaveBeenCalledWith(
      "https://readfrog.test/pricing?entry=extension_upgrade",
    )
  })

  it("leaves AI subtitles out, and does not ask for them, while simple mode has them off", () => {
    state.subtitlesOn = false
    state.builtInAi = { state: "remaining", percent: 80 }
    state.aiSubtitles = { state: "remaining", percent: 5 }
    const { container } = renderRing()
    expect(state.subtitlesEnabled.every((enabled) => !enabled)).toBe(true)
    const circumference = 2 * Math.PI * 7
    expect(arc(container)?.getAttribute("stroke-dasharray")).toBe(
      `${0.8 * circumference} ${circumference}`,
    )

    fireEvent.click(ringButton())
    expect(screen.queryByTestId("ai-subtitles-usage")).not.toBeInTheDocument()
  })
})
