// @vitest-environment jsdom

import type { AnalyticsFeature } from "@/types/analytics"
import type {
  BuiltInAiPromptFeature,
  BuiltInAiPromptPlan,
} from "@/utils/content-runtime/built-in-ai-prompt"
import type { QuotaWallArm } from "@/utils/hosted-ai/quota-wall-experiment"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  closeBuiltInAiPrompt,
  openBuiltInAiPrompt,
} from "@/utils/content-runtime/built-in-ai-prompt"
import { BuiltInAiPromptDialog } from "../built-in-ai-prompt-dialog"

const { mockSendMessage, mockTrackAction } = vi.hoisted(() => ({
  mockSendMessage: vi.fn<(...args: any[]) => any>(),
  mockTrackAction: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/message", () => ({ sendMessage: mockSendMessage }))

vi.mock("@/utils/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/analytics")>()),
  trackBuiltInAiPromptAction: mockTrackAction,
}))

const ANALYTICS_FEATURE_OF = {
  pageTranslation: "page_translation",
  selectionTranslation: "selection_translation",
  inputTranslation: "input_translation",
  videoSubtitles: "video_subtitles",
} as const satisfies Record<BuiltInAiPromptFeature, AnalyticsFeature>

const FEATURES = Object.keys(ANALYTICS_FEATURE_OF) as BuiltInAiPromptFeature[]

function openUpgradePrompt({
  plan = "free",
  feature = "pageTranslation",
  creditPack = false,
  quotaWall,
}: {
  plan?: BuiltInAiPromptPlan
  feature?: BuiltInAiPromptFeature
  creditPack?: boolean
  quotaWall?: QuotaWallArm
} = {}) {
  act(() => {
    openBuiltInAiPrompt({
      kind: "upgrade",
      plan,
      feature,
      analyticsFeature: ANALYTICS_FEATURE_OF[feature],
      trigger: "auto",
      ...(creditPack ? { creditPack: true } : {}),
      ...(quotaWall ? { quotaWall } : {}),
    })
  })
}

function inArm(variant: QuotaWallArm["variant"]): QuotaWallArm {
  return { variant, inExperiment: true }
}

function openedUrl() {
  const [, { url }] = mockSendMessage.mock.calls.find(([type]) => type === "openPage")!
  const { pathname, search } = new URL(url)
  return { pathname, search }
}

function buttonNames() {
  return screen.getAllByRole("button").map((button) => button.textContent)
}

/** The dialog's markup, less the IDs React makes afresh each time it opens. */
function dialogMarkup() {
  return screen
    .getByRole("dialog")
    .outerHTML.replaceAll(/ (id|aria-labelledby|aria-describedby)="[^"]*"/g, "")
}

describe("BuiltInAiPromptDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSendMessage.mockResolvedValue(undefined)
  })

  afterEach(() => {
    act(() => closeBuiltInAiPrompt())
  })

  it("records an upgrade as the dialog's, with the prompt's trigger, and opens pricing for the feature", () => {
    render(<BuiltInAiPromptDialog />)
    openUpgradePrompt()

    fireEvent.click(screen.getByRole("button", { name: "action.upgrade" }))

    expect(mockTrackAction).toHaveBeenCalledWith({
      feature: "page_translation",
      kind: "upgrade",
      presentation: "dialog",
      trigger: "auto",
      action: "upgrade",
    })
    const [, { url }] = mockSendMessage.mock.calls.find(([type]) => type === "openPage")!
    expect(new URL(url).searchParams.get("feature")).toBe("page_translation")
  })

  it("records a close as dismissed", () => {
    render(<BuiltInAiPromptDialog />)
    openUpgradePrompt()

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })

    expect(mockTrackAction).toHaveBeenCalledWith({
      feature: "page_translation",
      kind: "upgrade",
      presentation: "dialog",
      trigger: "auto",
      action: "dismissed",
    })
  })

  it("keeps Pro's dialog, link and events as they were: Pro is not in the experiment", () => {
    render(<BuiltInAiPromptDialog />)
    openUpgradePrompt({ plan: "pro" })

    expect(screen.getByText("hostedAi.builtInAiPrompt.upgradeDescriptionPro")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "action.upgrade" }))

    expect(openedUrl()).toEqual({
      pathname: "/pricing",
      search: "?entry=extension_quota_exhausted&feature=page_translation",
    })
    expect(mockTrackAction.mock.calls[0]![0]).not.toHaveProperty("variant")
  })
})

describe("BuiltInAiPromptDialog in the quota-wall experiment", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSendMessage.mockResolvedValue(undefined)
  })

  afterEach(() => {
    act(() => closeBuiltInAiPrompt())
  })

  it("draws control's dialog exactly as the one outside the experiment", () => {
    render(<BuiltInAiPromptDialog />)
    openUpgradePrompt()
    const outside = dialogMarkup()
    act(() => closeBuiltInAiPrompt())

    openUpgradePrompt({ quotaWall: inArm("control") })

    expect(dialogMarkup()).toBe(outside)
    expect(buttonNames()).toEqual([
      "hostedAi.builtInAiPrompt.useMachineTranslation",
      "action.upgrade",
      "Close",
    ])
    expect(screen.queryByRole("list")).not.toBeInTheDocument()
  })

  it("tags control's upgrade with its campaign and the event with its variant", () => {
    render(<BuiltInAiPromptDialog />)
    openUpgradePrompt({ quotaWall: inArm("control") })

    fireEvent.click(screen.getByRole("button", { name: "action.upgrade" }))

    expect(openedUrl()).toEqual({
      pathname: "/pricing",
      search: "?entry=extension_quota_exhausted&feature=page_translation&campaign=qwa-control",
    })
    expect(mockTrackAction).toHaveBeenCalledWith({
      feature: "page_translation",
      kind: "upgrade",
      presentation: "dialog",
      trigger: "auto",
      action: "upgrade",
      variant: "control",
    })
  })

  for (const variant of ["upgrade_first", "checkout"] as const) {
    for (const feature of FEATURES) {
      it(`leads ${variant}'s dialog for ${feature} with what Pro gives that feature`, () => {
        render(<BuiltInAiPromptDialog />)
        openUpgradePrompt({ feature, quotaWall: inArm(variant) })

        const copy = `hostedAi.builtInAiPrompt.upgradeFirst.${feature}`
        expect(screen.getByRole("heading")).toHaveTextContent(
          "hostedAi.builtInAiPrompt.upgradeTitle",
        )
        expect(screen.getByText(`${copy}.description`)).toBeInTheDocument()
        expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
          `${copy}.benefit1`,
          `${copy}.benefit2`,
          `${copy}.benefit3`,
        ])
        expect(screen.getByText("hostedAi.builtInAiPrompt.sharedQuotaNote")).toBeInTheDocument()
        // Upgrading on top, machine translation under it; no price on the button.
        expect(buttonNames()).toEqual([
          "hostedAi.builtInAiPrompt.upgradeToPro",
          "hostedAi.builtInAiPrompt.useMachineTranslation",
          "Close",
        ])
      })
    }
  }

  // The dialog opens by itself, so a stray Space or Enter presses the focused button: it
  // must be the same button in every arm, or the arms' upgrade rates are not comparable.
  for (const quotaWall of [
    undefined,
    inArm("control"),
    inArm("upgrade_first"),
    inArm("checkout"),
  ]) {
    it(`focuses machine translation first for ${quotaWall?.variant ?? "an account outside the experiment"}`, async () => {
      render(<BuiltInAiPromptDialog />)
      openUpgradePrompt({ quotaWall })

      await vi.waitFor(() =>
        expect(document.activeElement).toBe(
          screen.getByRole("button", { name: "hostedAi.builtInAiPrompt.useMachineTranslation" }),
        ),
      )
    })
  }

  it("sends upgrade_first's upgrade to pricing, tagged with its arm", () => {
    render(<BuiltInAiPromptDialog />)
    openUpgradePrompt({ quotaWall: inArm("upgrade_first") })

    fireEvent.click(screen.getByRole("button", { name: "hostedAi.builtInAiPrompt.upgradeToPro" }))

    expect(openedUrl()).toEqual({
      pathname: "/pricing",
      search:
        "?entry=extension_quota_exhausted&feature=page_translation&campaign=qwa-upgrade-first",
    })
    expect(mockTrackAction).toHaveBeenCalledWith({
      feature: "page_translation",
      kind: "upgrade",
      presentation: "dialog",
      trigger: "auto",
      action: "upgrade",
      variant: "upgrade_first",
    })
  })

  it("sends checkout's upgrade straight to Stripe, on Pro's monthly price", () => {
    render(<BuiltInAiPromptDialog />)
    openUpgradePrompt({ feature: "selectionTranslation", quotaWall: inArm("checkout") })

    fireEvent.click(screen.getByRole("button", { name: "hostedAi.builtInAiPrompt.upgradeToPro" }))

    expect(openedUrl()).toEqual({
      pathname: "/billing/checkout",
      search:
        "?plan=pro&interval=month&currency=usd&entry=extension_quota_exhausted&feature=selection_translation&campaign=qwa-checkout",
    })
    expect(mockTrackAction).toHaveBeenCalledWith({
      feature: "selection_translation",
      kind: "upgrade",
      presentation: "dialog",
      trigger: "auto",
      action: "upgrade",
      variant: "checkout",
    })
  })

  it("names the arm on a switch to machine translation", () => {
    // The switch stays pending: this test is about what it records first.
    mockSendMessage.mockReturnValue(new Promise(() => {}))
    render(<BuiltInAiPromptDialog />)
    openUpgradePrompt({ quotaWall: inArm("checkout") })

    fireEvent.click(
      screen.getByRole("button", { name: "hostedAi.builtInAiPrompt.useMachineTranslation" }),
    )

    expect(mockTrackAction).toHaveBeenCalledWith({
      feature: "page_translation",
      kind: "upgrade",
      presentation: "dialog",
      trigger: "auto",
      action: "machine_translation",
      variant: "checkout",
    })
  })

  it("names the arm on a close", () => {
    render(<BuiltInAiPromptDialog />)
    openUpgradePrompt({ quotaWall: inArm("upgrade_first") })

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })

    expect(mockTrackAction).toHaveBeenCalledWith({
      feature: "page_translation",
      kind: "upgrade",
      presentation: "dialog",
      trigger: "auto",
      action: "dismissed",
      variant: "upgrade_first",
    })
  })
})

describe("BuiltInAiPromptDialog with a credit pack", () => {
  const PACK_URL = {
    pathname: "/billing/credit-packs",
    search: "?pack=aiCredit&entry=extension_quota_exhausted&feature=page_translation",
  }
  const EVENT = {
    feature: "page_translation",
    kind: "upgrade",
    presentation: "dialog",
    trigger: "auto",
    credit_pack: true,
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockSendMessage.mockResolvedValue(undefined)
  })

  afterEach(() => {
    act(() => closeBuiltInAiPrompt())
  })

  it("offers Pro Ultra first, the pack second, and machine translation under them", async () => {
    render(<BuiltInAiPromptDialog />)
    openUpgradePrompt({ plan: "pro", creditPack: true })

    expect(screen.getByRole("heading")).toHaveTextContent("hostedAi.builtInAiPrompt.upgradeTitle")
    expect(
      screen.getByText("hostedAi.builtInAiPrompt.creditPackDescriptionPro"),
    ).toBeInTheDocument()
    expect(buttonNames()).toEqual([
      "action.upgradeToUltra",
      "action.buyAiCreditPack",
      "hostedAi.builtInAiPrompt.useMachineTranslation",
      "Close",
    ])
    // A stray key must not buy anything: the dialog opens by itself.
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "hostedAi.builtInAiPrompt.useMachineTranslation" }),
      ),
    )
  })

  it("sends Pro's upgrade to pricing, and records that the prompt offered the pack", () => {
    render(<BuiltInAiPromptDialog />)
    openUpgradePrompt({ plan: "pro", creditPack: true })

    fireEvent.click(screen.getByRole("button", { name: "action.upgradeToUltra" }))

    expect(openedUrl()).toEqual({
      pathname: "/pricing",
      search: "?entry=extension_quota_exhausted&feature=page_translation",
    })
    expect(mockTrackAction).toHaveBeenCalledWith({ ...EVENT, action: "upgrade" })
  })

  it.each(["pro", "ultra"] as const)(
    "sends %s's pack button to the pack page, with the pack chosen",
    (plan) => {
      render(<BuiltInAiPromptDialog />)
      openUpgradePrompt({ plan, creditPack: true })

      fireEvent.click(screen.getByRole("button", { name: "action.buyAiCreditPack" }))

      expect(openedUrl()).toEqual(PACK_URL)
      expect(mockTrackAction).toHaveBeenCalledWith({ ...EVENT, action: "buy_credit_pack" })
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    },
  )

  it("offers Ultra the pack alone, with machine translation under it", async () => {
    render(<BuiltInAiPromptDialog />)
    openUpgradePrompt({ plan: "ultra", creditPack: true })

    expect(screen.getByText("hostedAi.builtInAiPrompt.creditPackDescription")).toBeInTheDocument()
    expect(buttonNames()).toEqual([
      "action.buyAiCreditPack",
      "hostedAi.builtInAiPrompt.useMachineTranslation",
      "Close",
    ])
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "hostedAi.builtInAiPrompt.useMachineTranslation" }),
      ),
    )
  })

  it("records that the prompt offered the pack on a close", () => {
    render(<BuiltInAiPromptDialog />)
    openUpgradePrompt({ plan: "ultra", creditPack: true })

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })

    expect(mockTrackAction).toHaveBeenCalledWith({ ...EVENT, action: "dismissed" })
  })
})
