import type { HostedAiModel } from "@read-frog/providers"
import type { HostedAiReasoningUse } from "@/utils/hosted-ai/reasoning"
import type { HostedAiReasoning } from "@/utils/hosted-ai/types"
import type { I18nKey } from "@/utils/i18n"
import type { BuiltInAiUnavailability } from "@/utils/providers/provider-display"
import { IconAlertTriangle } from "@tabler/icons-react"
import { useAtomValue, useSetAtom } from "jotai"
import { useId } from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/base-ui/alert"
import { Badge } from "@/components/ui/base-ui/badge"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/base-ui/select"
import { configAtom, writeConfigAtom } from "@/utils/atoms/config"
import { formatHostedAiModelAlternatives } from "@/utils/hosted-ai/model-errors"
import {
  getDefaultHostedAiReasoning,
  getHostedAiReasoningChoice,
  getHostedAiReasoningForUse,
} from "@/utils/hosted-ai/reasoning"
import { i18n } from "@/utils/i18n"
import { SELECT_CONTENT_PROPS } from "../../../components/select-content-props"

const REASONING_LEVEL_LABEL_KEYS = {
  none: "options.apiProviders.builtInModel.reasoningLevels.none",
  minimal: "options.apiProviders.builtInModel.reasoningLevels.minimal",
  low: "options.apiProviders.builtInModel.reasoningLevels.low",
  medium: "options.apiProviders.builtInModel.reasoningLevels.medium",
  high: "options.apiProviders.builtInModel.reasoningLevels.high",
  xhigh: "options.apiProviders.builtInModel.reasoningLevels.xhigh",
} as const satisfies Record<HostedAiReasoning, I18nKey>

function getReasoningLevelLabel(level: HostedAiReasoning): string {
  return i18n.t(REASONING_LEVEL_LABEL_KEYS[level])
}

/**
 * How hard the model thinks for one use: a feature, or an AI action by its id.
 * Sits at the end of the use's row in the model's panel, so each use keeps a
 * level per model, and one switched back to this model finds the level it had
 * here. The menu offers the levels the server lists for the model, with the
 * use's default marked. A model with one level has nothing to choose, so no
 * control.
 *
 * Named after its row (`labelledBy`, the id of the row's name) and its own
 * title, so each row's select reads apart from the others ("Chat Reasoning").
 */
export function BuiltInModelReasoningSelect({
  model,
  use,
  labelledBy,
}: {
  model: HostedAiModel
  use: HostedAiReasoningUse
  labelledBy: string
}) {
  const choice = getHostedAiReasoningChoice(useAtomValue(configAtom).builtInAi, model.id, use)
  const setConfig = useSetAtom(writeConfigAtom)
  const titleId = useId()

  if (model.reasoning.levels.length < 2) {
    return null
  }

  const value = getHostedAiReasoningForUse(model, use, choice)
  const defaultLevel = getDefaultHostedAiReasoning(model, use)
  const title = i18n.t("options.apiProviders.form.reasoning.title")

  return (
    <Select<HostedAiReasoning>
      value={value}
      onValueChange={(level) => {
        if (!level) return
        void setConfig({ builtInAi: { models: { [model.id]: { reasoning: { [use]: level } } } } })
      }}
    >
      {/* As wide as its title and level need, so a longer title than Chinese's
          never hides the level; at least as wide as the Chinese one, so short
          ones line up. */}
      <SelectTrigger
        size="sm"
        aria-labelledby={`${labelledBy} ${titleId}`}
        className="min-w-[104px] shrink-0"
      >
        <SelectValue>
          {(level: HostedAiReasoning | null) => (
            <span className="flex items-center gap-1.5">
              <span id={titleId} className="text-muted-foreground">
                {title}
              </span>
              {level && <span>{getReasoningLevelLabel(level)}</span>}
            </span>
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent {...SELECT_CONTENT_PROPS}>
        <SelectGroup>
          {model.reasoning.levels.map((level) => (
            <SelectItem key={level} value={level}>
              <span className="flex items-center gap-2">
                <span>{getReasoningLevelLabel(level)}</span>
                {level === defaultLevel && (
                  <Badge variant="secondary" size="sm">
                    {i18n.t("options.apiProviders.builtInModel.reasoningDefault")}
                  </Badge>
                )}
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

/**
 * Warns on an advanced model's panel that it uses far more quota than a
 * standard model. Its own line in the warning colour, since a clause at the
 * end of the attribution was easy to read past.
 */
export function BuiltInModelQuotaWarning() {
  return (
    <p
      data-slot="built-in-model-quota-warning"
      className="flex items-start gap-1.5 text-sm leading-6 text-warning"
    >
      <IconAlertTriangle aria-hidden className="mt-1 size-4 shrink-0" />
      <span className="min-w-0">
        {i18n.t("options.apiProviders.builtInModel.advanceQuotaWarning")}
      </span>
    </p>
  )
}

/**
 * Says at the top of a model's panel that it cannot run, why, and which models
 * to switch its features to. Nothing switches by itself: the user picks.
 */
export function BuiltInModelUnavailableAlert({
  name,
  unavailability,
  alternativeNames,
}: {
  name: string
  unavailability: BuiltInAiUnavailability
  alternativeNames: readonly string[]
}) {
  return (
    <Alert variant="warning">
      <IconAlertTriangle aria-hidden />
      <AlertTitle>
        {unavailability === "removed"
          ? i18n.t("options.apiProviders.builtInModel.unavailableTitle.removed", [name])
          : i18n.t("options.apiProviders.builtInModel.unavailableTitle.temporary", [name])}
      </AlertTitle>
      <AlertDescription>
        {alternativeNames.length > 0
          ? i18n.t("options.apiProviders.builtInModel.unavailableDescription", [
              formatHostedAiModelAlternatives(alternativeNames),
            ])
          : i18n.t("options.apiProviders.builtInModel.unavailableDescriptionNoAlternatives")}
      </AlertDescription>
    </Alert>
  )
}
