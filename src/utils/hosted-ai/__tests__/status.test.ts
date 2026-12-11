import type { HostedAiFeature, HostedAiStatus, HostedAiTierStatus } from "../types"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string, values?: Array<string | number>) =>
      values?.length ? `${key}:${values.join(",")}` : key,
  },
}))

import {
  formatHostedAiResetAtLocal,
  getHostedAiCreditForFeature,
  getHostedAiModelVerdict,
  getHostedAiPools,
  getHostedAiTierDescription,
  getHostedAiTierStatus,
  isHostedAiTierBlocked,
} from "../status"
import { DEPRECATED_STATUS_FIELDS, testHostedAiModels } from "./test-models"

const ALL_FEATURES: HostedAiFeature[] = ["pageTranslation", "customAction", "noteSuggestion"]

function tier(overrides: Partial<HostedAiTierStatus> = {}): HostedAiTierStatus {
  return {
    accessAllowed: true,
    available: true,
    unavailableReason: null,
    upgradeTo: null,
    modelRevision: "normal-r7",
    ...overrides,
  }
}

function featureMap(
  entry: (feature: HostedAiFeature) => Record<"normal" | "advance", HostedAiTierStatus>,
): HostedAiStatus["featureStatus"] {
  return Object.fromEntries(
    ALL_FEATURES.map((feature) => [feature, entry(feature)]),
  ) as HostedAiStatus["featureStatus"]
}

describe("hosted AI status presentation", () => {
  it("reports no tier status for a feature the status has no entry for", () => {
    // PDF translation draws on the credit pools but has no per-tier status.
    const status: HostedAiStatus = {
      ...DEPRECATED_STATUS_FIELDS,
      creditPools: [],
      models: testHostedAiModels(),
      featureStatus: featureMap(() => ({ normal: tier(), advance: tier() })),
    }

    expect(getHostedAiTierStatus(status, "pdfTranslation", "normal")).toBeUndefined()
    expect(getHostedAiTierStatus(status, "pageTranslation", "normal")).toEqual(tier())
  })

  it("shows one shared weekly credit for both model tiers", () => {
    const status: HostedAiStatus = {
      ...DEPRECATED_STATUS_FIELDS,
      creditPools: [
        {
          periodKind: "weekly",
          usedPercent: 37.6,
          resetAt: "2026-08-10T00:00:00.000Z",
          features: ALL_FEATURES,
        },
      ],
      models: testHostedAiModels(),
      featureStatus: featureMap(() => ({
        normal: tier(),
        advance: tier({ modelRevision: "advance-r4" }),
      })),
    }

    const credit = getHostedAiCreditForFeature(status, "pageTranslation")
    const normalDescription = getHostedAiTierDescription(
      getHostedAiTierStatus(status, "pageTranslation", "normal"),
      { credit },
    )
    const ultraDescription = getHostedAiTierDescription(
      getHostedAiTierStatus(status, "pageTranslation", "advance"),
      { credit },
    )

    // No dollar figure: the response carries a percentage and a reset time only.
    // The reset moment renders in the runner's local timezone, so the expected
    // string is computed with the same formatter rather than hardcoded.
    expect(normalDescription).toBe(
      `hostedAi.availability.usedPercent:38 · hostedAi.availability.resetsAt:${formatHostedAiResetAtLocal(
        "2026-08-10T00:00:00.000Z",
      )}`,
    )
    expect(ultraDescription).toBe(normalDescription)
    // One pool shared by every feature resolves to the same entry each time.
    expect(getHostedAiCreditForFeature(status, "customAction")).toEqual(credit)
  })

  it("shows service unavailability without inventing credit for an unfunded page feature", () => {
    const status: HostedAiStatus = {
      ...DEPRECATED_STATUS_FIELDS,
      creditPools: [
        {
          periodKind: "daily",
          usedPercent: 10,
          resetAt: "2026-08-10T00:00:00.000Z",
          features: ["customAction"],
        },
      ],
      models: testHostedAiModels(),
      featureStatus: featureMap((feature) =>
        feature === "customAction"
          ? {
              normal: tier(),
              advance: tier({
                accessAllowed: false,
                available: false,
                unavailableReason: "ultra_required",
                modelRevision: "advance-r4",
              }),
            }
          : {
              normal: tier({ available: false, unavailableReason: "service_unavailable" }),
              advance: tier({
                accessAllowed: false,
                available: false,
                unavailableReason: "ultra_required",
                modelRevision: "advance-r4",
              }),
            },
      ),
    }

    // The daily pool funds Custom Action only, so page translation finds none.
    const credit = getHostedAiCreditForFeature(status, "pageTranslation")
    expect(credit).toBeUndefined()

    expect(
      getHostedAiTierDescription(getHostedAiTierStatus(status, "pageTranslation", "normal"), {
        credit,
      }),
    ).toBe("hostedAi.availability.serviceUnavailable")
    expect(
      getHostedAiTierDescription(getHostedAiTierStatus(status, "pageTranslation", "advance"), {
        credit,
      }),
    ).toBe("hostedAi.availability.ultraRequired")
  })

  it("finds a feature's recurring pool in pools and never offers a one-time pool for a tier description", () => {
    const oneTime = {
      periodKind: "once" as const,
      usedPercent: 12.5,
      expiresAt: "2026-11-25T00:00:00.000Z",
      features: ALL_FEATURES,
    }
    const daily = {
      periodKind: "daily" as const,
      usedPercent: 40,
      resetAt: "2026-08-10T00:00:00.000Z",
      features: ["customAction" as const],
    }
    const status: HostedAiStatus = {
      ...DEPRECATED_STATUS_FIELDS,
      creditPools: [daily, oneTime],
      models: testHostedAiModels(),
      featureStatus: featureMap(() => ({ normal: tier(), advance: tier() })),
    }

    expect(getHostedAiPools(status)).toEqual([daily, oneTime])
    expect(getHostedAiCreditForFeature(status, "customAction")).toEqual(daily)
    // Only the one-time pool funds page translation, and it has no reset to show.
    expect(getHostedAiCreditForFeature(status, "pageTranslation")).toBeUndefined()
  })

  it("reads no pools while there is no status", () => {
    expect(getHostedAiPools(undefined)).toEqual([])
  })

  // A server newer than this build can name a feature it does not know.
  it("leaves out a feature name it does not know, and a pool that pays for nothing else", () => {
    const weekly = { periodKind: "weekly" as const, usedPercent: 10, resetAt: null }
    const status: HostedAiStatus = {
      ...DEPRECATED_STATUS_FIELDS,
      creditPools: [
        { ...weekly, features: ["chat", "aFeatureOfNextYear"] },
        { ...weekly, periodKind: "daily", features: ["aFeatureOfNextYear"] },
      ],
      models: testHostedAiModels(),
      featureStatus: {
        chat: { normal: tier(), advance: tier() },
        aFeatureOfNextYear: { normal: tier(), advance: tier() },
      },
    }

    expect(getHostedAiPools(status)).toEqual([{ ...weekly, features: ["chat"] }])
    expect(getHostedAiCreditForFeature(status, "chat")).toEqual({ ...weekly, features: ["chat"] })
    expect(getHostedAiTierStatus(status, "chat", "normal")).toEqual(tier())
  })

  // `pools` and `features` stay in the response for extensions up to v1.66.0,
  // without Chat: what they say is not what this build goes by.
  it("goes by the status's new fields, not the deprecated ones", () => {
    const status: HostedAiStatus = {
      ...DEPRECATED_STATUS_FIELDS,
      creditPools: [],
      models: testHostedAiModels(),
      featureStatus: featureMap(() => ({ normal: tier(), advance: tier() })),
    }

    expect(DEPRECATED_STATUS_FIELDS.features.pageTranslation.normal.available).toBe(false)
    expect(getHostedAiTierStatus(status, "pageTranslation", "normal")).toEqual(tier())
    expect(getHostedAiModelVerdict(status, "pageTranslation", "gpt-6-luna").kind).toBe("usable")
  })

  it("says Pro or Ultra when Pro is the plan a tier asks for", () => {
    expect(
      getHostedAiTierDescription(
        tier({ available: false, unavailableReason: "pro_required", upgradeTo: "pro" }),
      ),
    ).toBe("hostedAi.availability.proRequired")
  })
})

describe("hosted AI model verdict", () => {
  function statusWith(
    options: {
      models?: HostedAiStatus["models"]
      normal?: HostedAiTierStatus
      advance?: HostedAiTierStatus
    } = {},
  ): HostedAiStatus {
    return {
      ...DEPRECATED_STATUS_FIELDS,
      creditPools: [],
      models: options.models ?? testHostedAiModels(),
      featureStatus: featureMap(() => ({
        normal: options.normal ?? tier(),
        advance: options.advance ?? tier({ modelRevision: "advance-r4" }),
      })),
    }
  }

  const ULTRA_WALL = tier({
    accessAllowed: false,
    available: false,
    unavailableReason: "ultra_required",
    upgradeTo: "ultra",
  })

  it("is unknown without a status, or from a server that lists no models", () => {
    expect(getHostedAiModelVerdict(undefined, "pageTranslation", "gpt-6-luna")).toEqual({
      kind: "unknown",
    })
    const { models: _models, ...withoutModels } = statusWith()
    expect(
      getHostedAiModelVerdict(withoutModels as HostedAiStatus, "pageTranslation", "gpt-6-luna"),
    ).toEqual({ kind: "unknown" })
  })

  it("is usable for a listed model the account's plan reaches", () => {
    const verdict = getHostedAiModelVerdict(statusWith(), "pageTranslation", "gpt-6-luna")

    expect(verdict.kind).toBe("usable")
    expect(verdict.kind === "usable" && verdict.model.name).toBe("GPT-6 Luna")
  })

  it("blocks a model whose tier the plan does not reach, naming the tier's status", () => {
    const verdict = getHostedAiModelVerdict(
      statusWith({ advance: ULTRA_WALL }),
      "pageTranslation",
      "gpt-6.2-sol",
    )

    expect(verdict).toMatchObject({ kind: "blocked", tierStatus: ULTRA_WALL })
  })

  it("does not block on the tier's service_unavailable, which is about its default model", () => {
    const verdict = getHostedAiModelVerdict(
      statusWith({ normal: tier({ available: false, unavailableReason: "service_unavailable" }) }),
      "pageTranslation",
      "claude-haiku-5-5",
    )

    expect(verdict.kind).toBe("usable")
  })

  it("says a model that cannot run is unavailable, and offers what the account can run instead", () => {
    const verdict = getHostedAiModelVerdict(
      statusWith({
        models: testHostedAiModels({ "gpt-6-luna": { available: false } }),
        advance: ULTRA_WALL,
      }),
      "pageTranslation",
      "gpt-6-luna",
    )

    expect(verdict.kind).toBe("unavailable")
    if (verdict.kind !== "unavailable") return
    expect(verdict.model?.name).toBe("GPT-6 Luna")
    // The advance models are walled off for this plan, so only the other
    // normal ones are offered, in the server's order.
    expect(verdict.alternatives.map((model) => model.id)).toEqual([
      "claude-haiku-5-5",
      "deepseek-v4.1-flash",
    ])
  })

  it("says a stored model the list dropped is unavailable", () => {
    const verdict = getHostedAiModelVerdict(statusWith(), "pageTranslation", "gpt-5-mini")

    expect(verdict.kind).toBe("unavailable")
    if (verdict.kind !== "unavailable") return
    expect(verdict.model).toBeUndefined()
    expect(verdict.alternatives).toHaveLength(5)
  })

  it("leaves out alternatives that are themselves unavailable or out of credit", () => {
    const verdict = getHostedAiModelVerdict(
      statusWith({
        models: testHostedAiModels({
          "gpt-6-luna": { available: false },
          "claude-haiku-5-5": { available: false },
        }),
        advance: tier({ available: false, unavailableReason: "quota_exhausted" }),
      }),
      "pageTranslation",
      "gpt-6-luna",
    )

    expect(verdict.kind === "unavailable" && verdict.alternatives.map((model) => model.id)).toEqual(
      ["deepseek-v4.1-flash"],
    )
  })

  it("treats every reason but service_unavailable as a blocked tier", () => {
    expect(isHostedAiTierBlocked(undefined)).toBe(false)
    expect(isHostedAiTierBlocked(tier())).toBe(false)
    expect(
      isHostedAiTierBlocked(tier({ available: false, unavailableReason: "service_unavailable" })),
    ).toBe(false)
    expect(
      isHostedAiTierBlocked(tier({ available: false, unavailableReason: "quota_exhausted" })),
    ).toBe(true)
    expect(isHostedAiTierBlocked(ULTRA_WALL)).toBe(true)
  })
})
