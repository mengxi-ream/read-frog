// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { browser } from "#imports"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { sendMessage } from "@/utils/message"
import { PlanBadge } from "../plan-badge"

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: any[]) => Promise<void>>(),
}))

describe("a plan badge that leads to pricing", () => {
  const close = vi.fn<() => void>()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(window, "close").mockImplementation(close)
    browser.extension.getViews = vi.fn<(...args: any[]) => any>(() => [window])
    render(
      <TooltipProvider>
        <PlanBadge plan="pro" upgradeTooltip="Needs Pro" />
      </TooltipProvider>,
    )
  })

  it("closes the popup, which phones leave in front, once pricing opened", async () => {
    let opened = () => {}
    vi.mocked(sendMessage).mockReturnValue(
      new Promise<void>((resolve) => {
        opened = resolve
      }),
    )

    fireEvent.click(screen.getByRole("button", { name: "Pro" }))
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith("openPage", {
      url: expect.stringContaining("/pricing"),
      active: true,
    })
    expect(close).not.toHaveBeenCalled()

    opened()
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
  })
})
