import type { HostedAiModelStatus, HostedAiStatus } from "@/utils/hosted-ai/types"

/**
 * `hostedAi.status.models` as the server's catalog lists it, in its order,
 * with each model's credit rate against Claude Haiku 5.5 as of 2026-12-13,
 * and what it reads as of 2026-12-15: every one reads images. Tests use these
 * instead of made-up models so names, tiers, reasoning levels and rates look
 * like what users see.
 */
export const TEST_HOSTED_AI_MODELS = [
  {
    id: "claude-haiku-5-5",
    name: "Claude Haiku 5.5",
    vendor: "anthropic",
    tier: "normal",
    modelRevision: "claude-haiku-5-5-r1",
    reasoning: { levels: ["none", "low", "medium", "high"], default: "none" },
    creditRate: { multiple: 1, baseline: "claude-haiku-5-5" },
    available: true,
    inputs: ["text", "image"],
  },
  {
    id: "gpt-6-luna",
    name: "GPT-6 Luna",
    vendor: "openai",
    tier: "normal",
    modelRevision: "gpt-6-luna-r1",
    reasoning: { levels: ["none", "low", "medium", "high", "xhigh"], default: "none" },
    creditRate: { multiple: 1, baseline: "claude-haiku-5-5" },
    available: true,
    inputs: ["text", "image"],
  },
  {
    id: "deepseek-v4.1-flash",
    name: "DeepSeek V4.1 Flash",
    vendor: "deepseek",
    tier: "normal",
    modelRevision: "deepseek-v4.1-flash-r1",
    reasoning: { levels: ["none", "low", "medium", "high"], default: "none" },
    creditRate: { multiple: 3, baseline: "claude-haiku-5-5" },
    available: true,
    inputs: ["text", "image"],
  },
  {
    id: "gpt-6.2-sol",
    name: "GPT-6.2 Sol",
    vendor: "openai",
    tier: "advance",
    modelRevision: "gpt-6.2-sol-r1",
    reasoning: { levels: ["low", "medium", "high", "xhigh"], default: "low" },
    creditRate: { multiple: 20, baseline: "claude-haiku-5-5" },
    available: true,
    inputs: ["text", "image"],
  },
  {
    id: "claude-sonnet-5-5",
    name: "Claude Sonnet 5.5",
    vendor: "anthropic",
    tier: "advance",
    modelRevision: "claude-sonnet-5-5-r1",
    reasoning: { levels: ["low", "medium", "high"], default: "low" },
    creditRate: { multiple: 20, baseline: "claude-haiku-5-5" },
    available: true,
    inputs: ["text", "image"],
  },
] as const satisfies readonly HostedAiModelStatus[]

export type TestHostedAiModelId = (typeof TEST_HOSTED_AI_MODELS)[number]["id"]

/** A fresh copy of the catalog, each model changed by `overrides` where named. */
export function testHostedAiModels(
  overrides: Partial<Record<TestHostedAiModelId, Partial<HostedAiModelStatus>>> = {},
): HostedAiModelStatus[] {
  return TEST_HOSTED_AI_MODELS.map((model) => ({
    ...structuredClone(model),
    reasoning: { levels: [...model.reasoning.levels], default: model.reasoning.default },
    inputs: [...model.inputs],
    ...overrides[model.id],
  }))
}

export const HAIKU_PROVIDER_ID = "read-frog-ai:claude-haiku-5-5"
export const LUNA_PROVIDER_ID = "read-frog-ai:gpt-6-luna"
export const SOL_PROVIDER_ID = "read-frog-ai:gpt-6.2-sol"

const WALLED_OFF = {
  accessAllowed: false,
  available: false,
  unavailableReason: "ultra_required",
  upgradeTo: "ultra",
  modelRevision: "deprecated",
} as const

/**
 * The half of a status response the extension no longer reads: `pools` and
 * `features`, which the server keeps for extensions up to v1.66.0. No pool,
 * and every feature walled off, so code that still read them would find no
 * credit and no access.
 */
export const DEPRECATED_STATUS_FIELDS: Pick<HostedAiStatus, "pools" | "features"> = {
  pools: [],
  features: {
    pageTranslation: { normal: WALLED_OFF, advance: WALLED_OFF },
    customAction: { normal: WALLED_OFF, advance: WALLED_OFF },
    noteSuggestion: { normal: WALLED_OFF, advance: WALLED_OFF },
    selectionTranslation: { normal: WALLED_OFF, advance: WALLED_OFF },
    videoSubtitles: { normal: WALLED_OFF, advance: WALLED_OFF },
    inputTranslation: { normal: WALLED_OFF, advance: WALLED_OFF },
    languageDetection: { normal: WALLED_OFF, advance: WALLED_OFF },
  },
}
