import { LANGUAGE_ENGLISH_NAMES } from "@read-frog/definitions"
import { isLLMProviderConfig } from "@read-frog/providers"
import { IconBookmarkPlus } from "@tabler/icons-react"
import { useAtomValue, useSetAtom } from "jotai"
import { use, useCallback, useEffect, useEffectEvent, useId, useMemo } from "react"
import { NoteSuggestionCard } from "@/components/note-suggestion/note-suggestion-card"
import { useNoteSuggestion } from "@/components/note-suggestion/use-note-suggestion"
import { Switch } from "@/components/ui/base-ui/switch"
import { normalizeSelectedText } from "@/entrypoints/content-runtime/selection/utils"
import { configAtom, writeConfigAtom } from "@/utils/atoms/config"
import { isFeatureOn, isFeatureSwitchOn, setFeatureOn } from "@/utils/features"
import { prepareTranslationText } from "@/utils/host/translate/text-preparation"
import { i18n } from "@/utils/i18n"
import { pastedTextPageSource } from "@/utils/page-source"
import { resolveProviderRefForCapability } from "@/utils/providers/provider-registry"
import { translateRequestAtom } from "../atoms"
import { TranslationHubSurfaceContext } from "../surface"

const FEATURE = "translationHub.noteSuggestion"

/**
 * 猜你想存 under the hub's translations: words worth saving, picked from the text once per
 * translation, with the action and model set for 猜你想存. Its switch is the hub's own and
 * starts off; until there are suggestions to show, and while it is off, the row with the
 * switch stands in for the card.
 */
export function HubNoteSuggestion({
  shown,
}: {
  /** False under the action's tab or another side panel tool, where it stays mounted. */
  shown: boolean
}) {
  const config = useAtomValue(configAtom)
  const writeConfig = useSetAtom(writeConfigAtom)
  const request = useAtomValue(translateRequestAtom)
  const surface = use(TranslationHubSurfaceContext)
  const switchId = useId()
  const isOn = isFeatureOn(config, FEATURE)
  const provider = useMemo(
    () =>
      resolveProviderRefForCapability(
        "noteSuggestion",
        config.providersConfig,
        config.selectionToolbar.noteSuggestion.providerId,
      ),
    [config.providersConfig, config.selectionToolbar.noteSuggestion.providerId],
  )
  const { suggestion, maybeFire, cancel, markShownOnce } = useNoteSuggestion(FEATURE)
  const sessionKey = request ? String(request.timestamp) : null
  const cardSuggestion = suggestion?.sessionKey === sessionKey ? suggestion : null
  // The card counts itself shown from an effect on this function, which runs again once it is
  // in sight.
  const markShownOnceInSight = useCallback(
    (key: string) => shown && isOn && markShownOnce(key),
    [isOn, markShownOnce, shown],
  )

  const fire = useEffectEvent(() => {
    // A suggestion still on its way is for text the hub no longer shows.
    cancel()
    if (!request || !isOn) return
    const preparedText = prepareTranslationText(request.inputText)
    if (
      preparedText === "" ||
      !provider ||
      (provider.kind === "local" &&
        !(provider.config.enabled && isLLMProviderConfig(provider.config)))
    ) {
      return
    }
    maybeFire({
      sessionKey: String(request.timestamp),
      selectionText: preparedText,
      savedSelectionText: normalizeSelectedText(request.inputText),
      paragraphsText: preparedText,
      targetLangName: LANGUAGE_ENGLISH_NAMES[request.targetLanguage],
      webTitle: "",
      page: pastedTextPageSource(request.inputText),
      provider,
    })
  })

  // Once per translation, and for the one on screen when the switch turns on.
  useEffect(() => {
    fire()
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the dependencies are re-run triggers, not values the effect body reads
  }, [request?.timestamp, isOn])

  useEffect(() => cancel, [cancel])

  return (
    <>
      {cardSuggestion && (
        // Only hidden while its switch is off: switched back on, it still knows what it saved.
        <div hidden={!isOn}>
          <NoteSuggestionCard
            key={cardSuggestion.sessionKey}
            suggestion={cardSuggestion}
            markShownOnce={markShownOnceInSight}
            noteOrigin={null}
            feature={FEATURE}
            surface={surface}
          />
        </div>
      )}
      {!(isOn && cardSuggestion) && (
        <div className="flex items-center gap-3 rounded-lg border border-dashed px-3 py-2.5">
          <IconBookmarkPlus className="size-4 shrink-0 text-muted-foreground" />
          <label htmlFor={switchId} className="min-w-0 flex-1 cursor-pointer">
            <span className="block text-sm font-medium">{i18n.t("noteSuggestion.title")}</span>
            <span className="block text-xs text-muted-foreground">
              {i18n.t("translationHub.noteSuggestionDescription")}
            </span>
          </label>
          <Switch
            id={switchId}
            checked={isFeatureSwitchOn(config, FEATURE)}
            onCheckedChange={(checked) => void writeConfig(setFeatureOn(FEATURE, checked))}
          />
        </div>
      )}
    </>
  )
}
