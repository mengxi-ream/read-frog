import type { BuiltInAiPromptVariant } from "@/types/analytics"
import type { SupportedUiLocale } from "@/utils/i18n/locales"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ANALYTICS_FEATURE, BUILT_IN_AI_PROMPT_VARIANTS } from "@/types/analytics"
import {
  assignQuotaWallVariant,
  getQuotaWallAnalytics,
  getQuotaWallArm,
  getQuotaWallUpgradeUrl,
  isUpgradeFirstPrompt,
} from "../quota-wall-experiment"

const { mockGetSession, uiLocale } = vi.hoisted(() => {
  const locale: { current: SupportedUiLocale } = { current: "en" }
  return {
    mockGetSession: vi.fn<() => Promise<{ data: { user: { id: string } } | null }>>(),
    uiLocale: locale,
  }
})

vi.mock("@/utils/auth/auth-client", () => ({ authClient: { getSession: mockGetSession } }))

// As vitest.setup.ts mocks it, but in the language each test picks.
vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
  getUiLocale: () => uiLocale.current,
}))

const FREE = { plan: "free", known: true } as const

/** The website's rule for `campaign` (pricing-attribution.ts): it drops any other value. */
const WEBSITE_CAMPAIGN = /^[\p{L}\p{N}_.-]{1,80}$/u

function signedInAs(id: string) {
  mockGetSession.mockResolvedValue({ data: { user: { id } } })
}

function arm(variant: BuiltInAiPromptVariant, inExperiment = true) {
  return { variant, inExperiment }
}

beforeEach(() => {
  vi.clearAllMocks()
  uiLocale.current = "en"
})

describe("assignQuotaWallVariant", () => {
  it("puts an account in the same arm every time", () => {
    expect(assignQuotaWallVariant("Xh3kQ9vLm2PzR8tYc1Nw")).toBe(
      assignQuotaWallVariant("Xh3kQ9vLm2PzR8tYc1Nw"),
    )
  })

  // Pinned: changing the hash, its salt or the order of the variants would move accounts
  // to another arm partway through the experiment.
  it("keeps each account in the arm it was first given", () => {
    expect(
      ["account-0", "account-1", "account-5", "Xh3kQ9vLm2PzR8tYc1Nw", "user_2a9F7c"].map(
        assignQuotaWallVariant,
      ),
    ).toEqual(["checkout", "control", "upgrade_first", "checkout", "upgrade_first"])
  })

  it("gives each arm about a third of accounts", () => {
    const total = 30_000
    const counts: Record<BuiltInAiPromptVariant, number> = {
      control: 0,
      upgrade_first: 0,
      checkout: 0,
    }
    for (let i = 0; i < total; i++) {
      counts[assignQuotaWallVariant(`account-${i}`)]++
    }

    for (const variant of BUILT_IN_AI_PROMPT_VARIANTS) {
      expect(Math.abs(counts[variant] / total - 1 / 3)).toBeLessThan(0.01)
    }
  })
})

describe("getQuotaWallArm", () => {
  it("puts a Free account in the arm its ID hashes to", async () => {
    signedInAs("account-5")

    await expect(getQuotaWallArm(FREE)).resolves.toEqual(arm("upgrade_first"))
  })

  it("keeps Pro out, without reading the account", async () => {
    signedInAs("account-5")

    await expect(getQuotaWallArm({ plan: "pro", known: true })).resolves.toBeUndefined()
    expect(mockGetSession).not.toHaveBeenCalled()
  })

  it("keeps out an account whose plan couldn't be read: it might be on Pro", async () => {
    signedInAs("account-5")

    await expect(getQuotaWallArm({ plan: "free", known: false })).resolves.toBeUndefined()
    expect(mockGetSession).not.toHaveBeenCalled()
  })

  it("keeps out an account with no ID to split it by", async () => {
    mockGetSession.mockResolvedValue({ data: null })
    await expect(getQuotaWallArm(FREE)).resolves.toBeUndefined()

    mockGetSession.mockRejectedValue(new Error("Receiving end does not exist"))
    await expect(getQuotaWallArm(FREE)).resolves.toBeUndefined()
  })

  it("gives every Free account the one variant once the experiment ends, untagged", async () => {
    signedInAs("account-1")

    await expect(getQuotaWallArm(FREE, "checkout")).resolves.toEqual(arm("checkout", false))
    await expect(getQuotaWallArm({ plan: "pro", known: true }, "checkout")).resolves.toBeUndefined()
    expect(mockGetSession).not.toHaveBeenCalled()
  })
})

describe("getQuotaWallUpgradeUrl", () => {
  const feature = ANALYTICS_FEATURE.PAGE_TRANSLATION

  function parts(url: string) {
    const { pathname, search } = new URL(url)
    return { pathname, search }
  }

  it("goes to pricing, as before the experiment, for an account outside it", () => {
    expect(parts(getQuotaWallUpgradeUrl(feature, undefined))).toEqual({
      pathname: "/pricing",
      search: "?entry=extension_quota_exhausted&feature=page_translation",
    })
  })

  it("tags the pricing link with the arm for control and upgrade_first", () => {
    expect(parts(getQuotaWallUpgradeUrl(feature, arm("control")))).toEqual({
      pathname: "/pricing",
      search: "?entry=extension_quota_exhausted&feature=page_translation&campaign=qwa-control",
    })
    expect(parts(getQuotaWallUpgradeUrl(feature, arm("upgrade_first")))).toEqual({
      pathname: "/pricing",
      search:
        "?entry=extension_quota_exhausted&feature=page_translation&campaign=qwa-upgrade-first",
    })
  })

  it("opens checkout for Pro, monthly, in the language's currency, for checkout", () => {
    const search = (currency: string) =>
      `?plan=pro&interval=month&currency=${currency}&entry=extension_quota_exhausted&feature=page_translation&campaign=qwa-checkout`

    expect(parts(getQuotaWallUpgradeUrl(feature, arm("checkout")))).toEqual({
      pathname: "/billing/checkout",
      search: search("usd"),
    })

    uiLocale.current = "zh-CN"
    expect(parts(getQuotaWallUpgradeUrl(feature, arm("checkout"))).search).toBe(search("cny"))

    uiLocale.current = "zh-TW"
    expect(parts(getQuotaWallUpgradeUrl(feature, arm("checkout"))).search).toBe(search("usd"))
  })

  it("leaves the campaign off once the experiment has ended", () => {
    expect(new URL(getQuotaWallUpgradeUrl(feature, arm("checkout", false))).search).toBe(
      "?plan=pro&interval=month&currency=usd&entry=extension_quota_exhausted&feature=page_translation",
    )
    expect(new URL(getQuotaWallUpgradeUrl(feature, arm("control", false))).search).toBe(
      "?entry=extension_quota_exhausted&feature=page_translation",
    )
  })

  it("only ever sends a campaign the website keeps", () => {
    for (const variant of BUILT_IN_AI_PROMPT_VARIANTS) {
      const campaign = new URL(getQuotaWallUpgradeUrl(feature, arm(variant))).searchParams.get(
        "campaign",
      )
      expect(campaign).toMatch(WEBSITE_CAMPAIGN)
    }
  })
})

describe("the arm's prompt and analytics", () => {
  it("leads with Pro's benefits for upgrade_first and checkout, and nowhere else", () => {
    expect(isUpgradeFirstPrompt(undefined)).toBe(false)
    expect(isUpgradeFirstPrompt(arm("control"))).toBe(false)
    expect(isUpgradeFirstPrompt(arm("upgrade_first"))).toBe(true)
    expect(isUpgradeFirstPrompt(arm("checkout"))).toBe(true)
    expect(isUpgradeFirstPrompt(arm("upgrade_first", false))).toBe(true)
  })

  it("names the variant only for an account in the experiment", () => {
    expect(getQuotaWallAnalytics(arm("checkout"))).toEqual({ variant: "checkout" })
    expect(getQuotaWallAnalytics(arm("checkout", false))).toEqual({})
    expect(getQuotaWallAnalytics(undefined)).toEqual({})
  })
})
