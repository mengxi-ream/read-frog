import { describe, expect, it } from "vitest"
import { ANALYTICS_FEATURE } from "@/types/analytics"
import { checkoutUrl, getCheckoutCurrency, pricingUrl, upgradeAction } from "@/utils/error-action"
import { SUPPORTED_UI_LOCALES } from "@/utils/i18n/locales"

/** The website reads both: `entry` says which wall, `feature` which feature hit it. */
const ATTRIBUTION_FEATURE = /^[a-z][a-z0-9_]{0,47}$/

describe("pricing links", () => {
  it("names the feature that hit the wall", () => {
    const url = new URL(pricingUrl("extension_quota_exhausted", ANALYTICS_FEATURE.WORD_ANNOTATION))

    expect(url.pathname).toBe("/pricing")
    expect(url.searchParams.get("entry")).toBe("extension_quota_exhausted")
    expect(url.searchParams.get("feature")).toBe("word_annotation")
  })

  it("leaves the feature off a wall no single feature raised", () => {
    const url = new URL(pricingUrl("extension_plan_badge"))

    expect(url.searchParams.get("entry")).toBe("extension_plan_badge")
    expect(url.searchParams.has("feature")).toBe(false)
  })

  it("carries the feature through the upgrade button", () => {
    const action = upgradeAction("extension_video_quota", ANALYTICS_FEATURE.VIDEO_SUBTITLES)

    expect(action.label).toBe("action.upgrade")
    expect(new URL(action.url).searchParams.get("feature")).toBe("video_subtitles")
  })

  it("only ever sends a feature name the website accepts", () => {
    for (const feature of Object.values(ANALYTICS_FEATURE)) {
      expect(feature).toMatch(ATTRIBUTION_FEATURE)
    }
  })

  it("tags the link with a campaign when given one", () => {
    const url = new URL(
      pricingUrl("extension_quota_exhausted", ANALYTICS_FEATURE.PAGE_TRANSLATION, "qwa-control"),
    )

    expect(url.search).toBe(
      "?entry=extension_quota_exhausted&feature=page_translation&campaign=qwa-control",
    )
  })
})

describe("checkout links", () => {
  it("names the plan, interval and currency the checkout page needs, then the attribution", () => {
    const url = new URL(
      checkoutUrl({
        plan: "pro",
        interval: "month",
        currency: "cny",
        entry: "extension_quota_exhausted",
        feature: ANALYTICS_FEATURE.SELECTION_TRANSLATION,
        campaign: "qwa-checkout",
      }),
    )

    expect(url.pathname).toBe("/billing/checkout")
    expect(url.search).toBe(
      "?plan=pro&interval=month&currency=cny&entry=extension_quota_exhausted&feature=selection_translation&campaign=qwa-checkout",
    )
  })

  it("leaves off the feature and campaign it isn't given", () => {
    const url = new URL(
      checkoutUrl({ plan: "pro", interval: "year", currency: "usd", entry: "extension_upgrade" }),
    )

    expect(url.search).toBe("?plan=pro&interval=year&currency=usd&entry=extension_upgrade")
  })

  it("checks out in yuan for Simplified Chinese and US dollars for every other language", () => {
    expect(getCheckoutCurrency("zh-CN")).toBe("cny")
    for (const locale of SUPPORTED_UI_LOCALES.filter((other) => other !== "zh-CN")) {
      expect(getCheckoutCurrency(locale)).toBe("usd")
    }
  })
})
