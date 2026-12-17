// @vitest-environment jsdom

import type { BuiltInAiRefusalPromptOptions } from "../built-in-ai-prompt"
import type { BuiltInAiPromptVariant } from "@/types/analytics"
import type { BuiltInAiUpgradePlanRead } from "@/utils/hosted-ai/upgrade-plan"
import { renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ANALYTICS_FEATURE, BUILT_IN_AI_PROMPT_VARIANTS } from "@/types/analytics"
import { assignQuotaWallVariant } from "@/utils/hosted-ai/quota-wall-experiment"
import { HostedAiProviderUnavailableError } from "@/utils/providers/provider-ref"
import {
  closeBuiltInAiPrompt,
  promptForBuiltInAiRefusal,
  useBuiltInAiPrompt,
} from "../built-in-ai-prompt"

const {
  mockCanBuyCreditPack,
  mockGetBuiltInAiUpgradePlan,
  mockGetSession,
  mockSendMessage,
  mockToastAdd,
  mockToastClose,
} = vi.hoisted(() => ({
  mockCanBuyCreditPack: vi.fn<(pack: string) => Promise<boolean>>(),
  mockGetBuiltInAiUpgradePlan: vi.fn<() => Promise<BuiltInAiUpgradePlanRead | null>>(),
  mockGetSession: vi.fn<() => Promise<{ data: { user: { id: string } } | null }>>(),
  mockSendMessage: vi.fn<(...args: any[]) => any>(),
  mockToastAdd: vi.fn<(...args: any[]) => any>(),
  mockToastClose: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/auth/auth-client", () => ({ authClient: { getSession: mockGetSession } }))

vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: mockToastAdd, close: mockToastClose },
}))

vi.mock("@/utils/hosted-ai/upgrade-plan", () => ({
  getBuiltInAiUpgradePlan: mockGetBuiltInAiUpgradePlan,
}))

vi.mock("@/utils/credit-packs", () => ({ canBuyCreditPack: mockCanBuyCreditPack }))

vi.mock("@/utils/message", () => ({
  sendMessage: mockSendMessage,
}))

/** The status check's refusal before a run: a guest. */
function guestRefusal() {
  return new HostedAiProviderUnavailableError(
    {} as never,
    "Log in to use Built-in AI",
    undefined,
    "authentication_required",
  )
}

/** The server's refusal during a run, relayed from the background: a spent pool. */
function spentPoolError() {
  return Object.assign(new Error("Built-in AI quota used up"), {
    code: "HOSTED_AI_QUOTA_EXHAUSTED",
  })
}

const OPTIONS: BuiltInAiRefusalPromptOptions = {
  feature: "inputTranslation",
  analyticsFeature: ANALYTICS_FEATURE.INPUT_TRANSLATION,
  trigger: "user",
}

function trackedEvents() {
  return mockSendMessage.mock.calls
    .filter(([type]) => type === "trackBuiltInAiPromptEvent")
    .map(([, event]) => event)
}

/** Renders what the selection UI's dialog reads, so this frame has a dialog host. */
function renderDialogHost() {
  return renderHook(() => useBuiltInAiPrompt())
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGetBuiltInAiUpgradePlan.mockResolvedValue({ plan: "free", known: true })
  mockCanBuyCreditPack.mockResolvedValue(false)
  // No account to split by: the quota-wall experiment takes no one but in its own tests.
  mockGetSession.mockResolvedValue({ data: null })
  mockSendMessage.mockResolvedValue(undefined)
  mockToastAdd.mockImplementation(({ id }: { id: string }) => id)
})

afterEach(() => {
  closeBuiltInAiPrompt()
})

describe("promptForBuiltInAiRefusal", () => {
  it("leaves anything but a refusal to the caller", async () => {
    renderDialogHost()

    await expect(promptForBuiltInAiRefusal(new Error("Failed"), OPTIONS)).resolves.toBe(false)
    await expect(
      promptForBuiltInAiRefusal(
        Object.assign(new Error("x"), { code: "HOSTED_AI_MODEL_UNAVAILABLE" }),
        OPTIONS,
      ),
    ).resolves.toBe(false)
    await expect(
      promptForBuiltInAiRefusal(
        new HostedAiProviderUnavailableError({} as never, "Down", undefined, "service_unavailable"),
        OPTIONS,
      ),
    ).resolves.toBe(false)

    expect(mockToastAdd).not.toHaveBeenCalled()
    expect(trackedEvents()).toEqual([])
  })

  it("asks a guest the status check refused to log in, without reading the plan", async () => {
    const host = renderDialogHost()
    const retry = vi.fn<() => void>()

    await expect(promptForBuiltInAiRefusal(guestRefusal(), { ...OPTIONS, retry })).resolves.toBe(
      true,
    )

    await vi.waitFor(() =>
      expect(host.result.current).toEqual({
        kind: "logIn",
        feature: "inputTranslation",
        analyticsFeature: "input_translation",
        trigger: "user",
        retry,
      }),
    )
    expect(mockGetBuiltInAiUpgradePlan).not.toHaveBeenCalled()
    expect(mockToastAdd).not.toHaveBeenCalled()
    expect(trackedEvents()).toEqual([
      {
        event: "built_in_ai_prompt_shown",
        properties: {
          feature: "input_translation",
          kind: "log_in",
          presentation: "dialog",
          trigger: "user",
        },
      },
    ])
  })

  it.each(["free", "pro"] as const)(
    "asks a %s account the server refused mid-run to upgrade",
    async (plan) => {
      mockGetBuiltInAiUpgradePlan.mockResolvedValue({ plan, known: true })
      const host = renderDialogHost()

      await expect(promptForBuiltInAiRefusal(spentPoolError(), OPTIONS)).resolves.toBe(true)

      await vi.waitFor(() =>
        expect(host.result.current).toMatchObject({
          kind: "upgrade",
          plan,
          feature: "inputTranslation",
        }),
      )
      expect(trackedEvents()).toEqual([
        {
          event: "built_in_ai_prompt_shown",
          properties: {
            feature: "input_translation",
            kind: "upgrade",
            presentation: "dialog",
            trigger: "user",
          },
        },
      ])
    },
  )

  it("offers Ultra nothing when it may not buy a credit pack: it has no plan to upgrade to", async () => {
    mockGetBuiltInAiUpgradePlan.mockResolvedValue(null)
    const host = renderDialogHost()

    await expect(promptForBuiltInAiRefusal(spentPoolError(), OPTIONS)).resolves.toBe(false)

    expect(host.result.current).toBeNull()
    expect(mockToastAdd).not.toHaveBeenCalled()
    expect(trackedEvents()).toEqual([])
  })

  it("leaves a kind the caller doesn't ask about to the caller", async () => {
    renderDialogHost()

    await expect(
      promptForBuiltInAiRefusal(guestRefusal(), { ...OPTIONS, kinds: ["upgrade"] }),
    ).resolves.toBe(false)
    expect(trackedEvents()).toEqual([])
  })

  it("shows a toast with the upgrade button, carrying the feature, where no dialog is drawn", async () => {
    await expect(
      promptForBuiltInAiRefusal(spentPoolError(), {
        ...OPTIONS,
        feature: "videoSubtitles",
        analyticsFeature: ANALYTICS_FEATURE.VIDEO_SUBTITLES,
        trigger: "auto",
      }),
    ).resolves.toBe(true)

    expect(mockToastAdd).toHaveBeenCalledOnce()
    const toast = mockToastAdd.mock.calls[0]![0]
    expect(toast).toMatchObject({
      id: "built-in-ai-refusal-video_subtitles",
      type: "error",
      title: "Built-in AI quota used up",
    })
    expect(trackedEvents()).toEqual([
      {
        event: "built_in_ai_prompt_shown",
        properties: {
          feature: "video_subtitles",
          kind: "upgrade",
          presentation: "toast",
          trigger: "auto",
        },
      },
    ])

    toast.actionProps.onClick()

    expect(mockToastClose).toHaveBeenCalledWith("built-in-ai-refusal-video_subtitles")
    const opened = mockSendMessage.mock.calls.find(([type]) => type === "openPage")
    const url = new URL(opened![1].url)
    expect(url.pathname).toBe("/pricing")
    expect(url.searchParams.get("entry")).toBe("extension_quota_exhausted")
    expect(url.searchParams.get("feature")).toBe("video_subtitles")
    expect(trackedEvents()).toContainEqual({
      event: "built_in_ai_prompt_action",
      properties: {
        feature: "video_subtitles",
        kind: "upgrade",
        presentation: "toast",
        trigger: "auto",
        action: "upgrade",
      },
    })
  })

  it("gives a guest's toast the log-in button", async () => {
    await promptForBuiltInAiRefusal(guestRefusal(), OPTIONS)

    const toast = mockToastAdd.mock.calls[0]![0]
    toast.actionProps.onClick()

    const opened = mockSendMessage.mock.calls.find(([type]) => type === "openPage")
    expect(new URL(opened![1].url).pathname).toBe("/log-in")
    expect(trackedEvents()).toContainEqual({
      event: "built_in_ai_prompt_action",
      properties: {
        feature: "input_translation",
        kind: "log_in",
        presentation: "toast",
        trigger: "user",
        action: "log_in",
      },
    })
  })

  it("shows the toast when mayOpenDialog says no, and the dialog when it says yes", async () => {
    const host = renderDialogHost()
    const mayOpenDialog = vi.fn<() => Promise<boolean>>().mockResolvedValue(false)

    await promptForBuiltInAiRefusal(spentPoolError(), { ...OPTIONS, mayOpenDialog })

    expect(mayOpenDialog).toHaveBeenCalledWith("upgrade")
    expect(mockToastAdd).toHaveBeenCalledOnce()
    expect(host.result.current).toBeNull()

    mayOpenDialog.mockResolvedValue(true)
    await promptForBuiltInAiRefusal(spentPoolError(), { ...OPTIONS, mayOpenDialog })

    await vi.waitFor(() => expect(host.result.current).toMatchObject({ kind: "upgrade" }))
    expect(mockToastAdd).toHaveBeenCalledOnce()
  })

  it("falls back to the toast when mayOpenDialog fails", async () => {
    const host = renderDialogHost()

    await promptForBuiltInAiRefusal(spentPoolError(), {
      ...OPTIONS,
      mayOpenDialog: () => Promise.reject(new Error("Receiving end does not exist")),
    })

    expect(mockToastAdd).toHaveBeenCalledOnce()
    expect(host.result.current).toBeNull()
  })

  it("runs beforePrompt before opening the dialog", async () => {
    const host = renderDialogHost()
    const order: string[] = []
    let current: unknown = "unset"

    await promptForBuiltInAiRefusal(spentPoolError(), {
      ...OPTIONS,
      beforePrompt: () => {
        order.push("beforePrompt")
        current = host.result.current
      },
    })

    expect(order).toEqual(["beforePrompt"])
    expect(current).toBeNull()
    await vi.waitFor(() => expect(host.result.current).toMatchObject({ kind: "upgrade" }))
  })

  it("runs beforePrompt before the toast too, in a frame with no dialog", async () => {
    const order: string[] = []
    mockToastAdd.mockImplementation(({ id }: { id: string }) => {
      order.push("toast")
      return id
    })

    await promptForBuiltInAiRefusal(spentPoolError(), {
      ...OPTIONS,
      beforePrompt: () => {
        order.push("beforePrompt")
      },
    })

    expect(order).toEqual(["beforePrompt", "toast"])
  })

  it("drops the prompt when its run stopped while the plan loaded", async () => {
    const host = renderDialogHost()
    let current = true
    mockGetBuiltInAiUpgradePlan.mockImplementation(async () => {
      current = false
      return { plan: "free", known: true }
    })

    await expect(
      promptForBuiltInAiRefusal(spentPoolError(), { ...OPTIONS, isCurrent: () => current }),
    ).resolves.toBe(true)

    expect(host.result.current).toBeNull()
    expect(mockToastAdd).not.toHaveBeenCalled()
    expect(trackedEvents()).toEqual([])
  })

  it("asks once while the same question is on screen", async () => {
    renderDialogHost()

    await promptForBuiltInAiRefusal(spentPoolError(), OPTIONS)
    await expect(promptForBuiltInAiRefusal(spentPoolError(), OPTIONS)).resolves.toBe(true)

    expect(trackedEvents()).toHaveLength(1)
  })
})

describe("promptForBuiltInAiRefusal in the quota-wall experiment", () => {
  /** An account ID the hash puts in the arm. */
  function accountIn(variant: BuiltInAiPromptVariant): string {
    for (let i = 0; ; i++) {
      if (assignQuotaWallVariant(`account-${i}`) === variant) {
        return `account-${i}`
      }
    }
  }

  function signedInAs(id: string) {
    mockGetSession.mockResolvedValue({ data: { user: { id } } })
  }

  const SUBTITLES: BuiltInAiRefusalPromptOptions = {
    feature: "videoSubtitles",
    analyticsFeature: ANALYTICS_FEATURE.VIDEO_SUBTITLES,
    trigger: "auto",
  }

  function clickToastButton() {
    const toast = mockToastAdd.mock.calls[0]![0]
    toast.actionProps.onClick()
    const opened = mockSendMessage.mock.calls.find(([type]) => type === "openPage")
    const url = new URL(opened![1].url)
    return { toast, pathname: url.pathname, search: url.search }
  }

  it.each(BUILT_IN_AI_PROMPT_VARIANTS)(
    "opens a Free account's dialog in its %s arm, and names the arm",
    async (variant) => {
      signedInAs(accountIn(variant))
      const host = renderDialogHost()

      await promptForBuiltInAiRefusal(spentPoolError(), OPTIONS)

      await vi.waitFor(() =>
        expect(host.result.current).toMatchObject({
          kind: "upgrade",
          plan: "free",
          quotaWall: { variant, inExperiment: true },
        }),
      )
      expect(trackedEvents()).toEqual([
        {
          event: "built_in_ai_prompt_shown",
          properties: {
            feature: "input_translation",
            kind: "upgrade",
            presentation: "dialog",
            trigger: "user",
            variant,
          },
        },
      ])
    },
  )

  it.each([
    [
      "control",
      "/pricing",
      "?entry=extension_quota_exhausted&feature=video_subtitles&campaign=qwa-control",
    ],
    [
      "upgrade_first",
      "/pricing",
      "?entry=extension_quota_exhausted&feature=video_subtitles&campaign=qwa-upgrade-first",
    ],
    [
      "checkout",
      "/billing/checkout",
      "?plan=pro&interval=month&currency=usd&entry=extension_quota_exhausted&feature=video_subtitles&campaign=qwa-checkout",
    ],
  ] as const)(
    "keeps the toast as it was for %s, its button going where the arm's does",
    async (variant, pathname, search) => {
      signedInAs(accountIn(variant))

      await promptForBuiltInAiRefusal(spentPoolError(), SUBTITLES)
      const clicked = clickToastButton()

      expect(clicked.toast).toMatchObject({
        id: "built-in-ai-refusal-video_subtitles",
        type: "error",
        title: "Built-in AI quota used up",
        actionProps: { children: "action.upgrade" },
      })
      expect(clicked).toMatchObject({ pathname, search })
      const properties = {
        feature: "video_subtitles",
        kind: "upgrade",
        presentation: "toast",
        trigger: "auto",
        variant,
      }
      expect(trackedEvents()).toEqual([
        { event: "built_in_ai_prompt_shown", properties },
        { event: "built_in_ai_prompt_action", properties: { ...properties, action: "upgrade" } },
      ])
    },
  )

  it.each([
    ["a Pro account", { plan: "pro", known: true }, "account-0"],
    ["an account whose plan couldn't be read", { plan: "free", known: false }, "account-0"],
    ["a Free account with no ID to split by", { plan: "free", known: true }, null],
  ] as const)("keeps %s out: its prompt and link stay as they were", async (_, planRead, id) => {
    mockGetBuiltInAiUpgradePlan.mockResolvedValue(planRead)
    if (id) {
      signedInAs(id)
    }
    const host = renderDialogHost()

    await promptForBuiltInAiRefusal(spentPoolError(), OPTIONS)
    await vi.waitFor(() => expect(host.result.current).toMatchObject({ kind: "upgrade" }))
    expect(host.result.current).not.toHaveProperty("quotaWall")

    // Then the toast, in a frame that draws no dialog.
    host.unmount()
    closeBuiltInAiPrompt()
    await promptForBuiltInAiRefusal(spentPoolError(), OPTIONS)
    const clicked = clickToastButton()

    expect(clicked).toMatchObject({
      pathname: "/pricing",
      search: "?entry=extension_quota_exhausted&feature=input_translation",
    })
    for (const { properties } of trackedEvents()) {
      expect(properties).not.toHaveProperty("variant")
    }
    expect(trackedEvents()).toHaveLength(3)
  })

  it("leaves a guest's log-in prompt as it was, without reading the account", async () => {
    signedInAs("account-0")
    const host = renderDialogHost()

    await promptForBuiltInAiRefusal(guestRefusal(), OPTIONS)

    await vi.waitFor(() => expect(host.result.current).toMatchObject({ kind: "logIn" }))
    expect(host.result.current).not.toHaveProperty("quotaWall")
    expect(mockGetSession).not.toHaveBeenCalled()
    expect(trackedEvents()[0]!.properties).not.toHaveProperty("variant")
  })
})

describe("promptForBuiltInAiRefusal with credit packs", () => {
  const PACK_URL =
    "https://www.readfrog.app/billing/credit-packs?pack=aiCredit&entry=extension_quota_exhausted&feature=input_translation"

  function openedUrl() {
    return mockSendMessage.mock.calls.find(([type]) => type === "openPage")?.[1].url
  }

  it.each([
    ["Free", { plan: "free", known: true }],
    ["an unreadable plan", { plan: "free", known: false }],
  ] as const)("doesn't ask whether %s may buy one", async (_, planRead) => {
    mockGetBuiltInAiUpgradePlan.mockResolvedValue(planRead)
    const host = renderDialogHost()

    await promptForBuiltInAiRefusal(spentPoolError(), OPTIONS)

    await vi.waitFor(() => expect(host.result.current).toMatchObject({ kind: "upgrade" }))
    expect(mockCanBuyCreditPack).not.toHaveBeenCalled()
    expect(host.result.current).not.toHaveProperty("creditPack")
  })

  it("offers a Pro account that may buy one the pack beside the upgrade", async () => {
    mockGetBuiltInAiUpgradePlan.mockResolvedValue({ plan: "pro", known: true })
    mockCanBuyCreditPack.mockResolvedValue(true)
    const host = renderDialogHost()

    await expect(promptForBuiltInAiRefusal(spentPoolError(), OPTIONS)).resolves.toBe(true)

    await vi.waitFor(() =>
      expect(host.result.current).toEqual({
        kind: "upgrade",
        plan: "pro",
        creditPack: true,
        feature: "inputTranslation",
        analyticsFeature: "input_translation",
        trigger: "user",
        retry: undefined,
      }),
    )
    expect(mockCanBuyCreditPack).toHaveBeenCalledWith("aiCredit")
    expect(trackedEvents()).toEqual([
      {
        event: "built_in_ai_prompt_shown",
        properties: {
          feature: "input_translation",
          kind: "upgrade",
          presentation: "dialog",
          trigger: "user",
          credit_pack: true,
        },
      },
    ])
  })

  it("keeps a Pro account that may not buy one, as on a trial, on the prompt as it was", async () => {
    mockGetBuiltInAiUpgradePlan.mockResolvedValue({ plan: "pro", known: true })
    const host = renderDialogHost()

    await promptForBuiltInAiRefusal(spentPoolError(), OPTIONS)

    await vi.waitFor(() => expect(host.result.current).toMatchObject({ plan: "pro" }))
    expect(host.result.current).not.toHaveProperty("creditPack")
    expect(trackedEvents()[0]!.properties).not.toHaveProperty("credit_pack")
  })

  it("offers Ultra the pack when it may buy one", async () => {
    mockGetBuiltInAiUpgradePlan.mockResolvedValue(null)
    mockCanBuyCreditPack.mockResolvedValue(true)
    const host = renderDialogHost()

    await expect(promptForBuiltInAiRefusal(spentPoolError(), OPTIONS)).resolves.toBe(true)

    await vi.waitFor(() =>
      expect(host.result.current).toMatchObject({
        kind: "upgrade",
        plan: "ultra",
        creditPack: true,
      }),
    )
    expect(host.result.current).not.toHaveProperty("quotaWall")
    expect(trackedEvents()).toEqual([
      {
        event: "built_in_ai_prompt_shown",
        properties: {
          feature: "input_translation",
          kind: "upgrade",
          presentation: "dialog",
          trigger: "user",
          credit_pack: true,
        },
      },
    ])
  })

  it("gives Ultra's toast the pack button, where no dialog is drawn", async () => {
    mockGetBuiltInAiUpgradePlan.mockResolvedValue(null)
    mockCanBuyCreditPack.mockResolvedValue(true)

    await expect(promptForBuiltInAiRefusal(spentPoolError(), OPTIONS)).resolves.toBe(true)

    const toast = mockToastAdd.mock.calls[0]![0]
    expect(toast).toMatchObject({
      title: "Built-in AI quota used up",
      actionProps: { children: "action.buyAiCreditPack" },
    })
    toast.actionProps.onClick()

    expect(openedUrl()).toBe(PACK_URL)
    const properties = {
      feature: "input_translation",
      kind: "upgrade",
      presentation: "toast",
      trigger: "user",
      credit_pack: true,
    }
    expect(trackedEvents()).toEqual([
      { event: "built_in_ai_prompt_shown", properties },
      {
        event: "built_in_ai_prompt_action",
        properties: { ...properties, action: "buy_credit_pack" },
      },
    ])
  })

  it("leads a Pro account's toast with the upgrade, as the dialog does, and offers no pack there", async () => {
    mockGetBuiltInAiUpgradePlan.mockResolvedValue({ plan: "pro", known: true })
    mockCanBuyCreditPack.mockResolvedValue(true)

    await promptForBuiltInAiRefusal(spentPoolError(), OPTIONS)

    const toast = mockToastAdd.mock.calls[0]![0]
    expect(toast).toMatchObject({ actionProps: { children: "action.upgrade" } })
    toast.actionProps.onClick()

    expect(new URL(openedUrl()).pathname).toBe("/pricing")
    for (const { properties } of trackedEvents()) {
      expect(properties).not.toHaveProperty("credit_pack")
    }
    expect(trackedEvents()[1]!.properties).toMatchObject({ action: "upgrade" })
  })
})
