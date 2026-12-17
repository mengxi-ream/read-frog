import type { HostedAiReasoning } from "@/utils/hosted-ai/types"
import type { I18nKey } from "@/utils/i18n"
import { i18n } from "@/utils/i18n"

const REASONING_LEVEL_LABEL_KEYS = {
  none: "options.apiProviders.builtInModel.reasoningLevels.none",
  minimal: "options.apiProviders.builtInModel.reasoningLevels.minimal",
  low: "options.apiProviders.builtInModel.reasoningLevels.low",
  medium: "options.apiProviders.builtInModel.reasoningLevels.medium",
  high: "options.apiProviders.builtInModel.reasoningLevels.high",
  xhigh: "options.apiProviders.builtInModel.reasoningLevels.xhigh",
} as const satisfies Record<HostedAiReasoning, I18nKey>

/** A Built-in AI reasoning level's name, as the options page and Chat show it. */
export function getReasoningLevelLabel(level: HostedAiReasoning): string {
  return i18n.t(REASONING_LEVEL_LABEL_KEYS[level])
}
