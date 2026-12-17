import type { ErrorAction } from "@/utils/error-action"
import { LANGUAGE_ENGLISH_NAMES } from "@read-frog/definitions"
import { findHostedAiModel, isLLMProviderConfig } from "@read-frog/providers"
import {
  IconAlertCircle,
  IconChevronDown,
  IconCopy,
  IconDots,
  IconLoader2,
  IconPlayerStopFilled,
  IconRefresh,
  IconVolume,
  IconX,
} from "@tabler/icons-react"
import { useMutation } from "@tanstack/react-query"
import { useAtom, useAtomValue, useSetAtom } from "jotai"
import { use, useEffect, useEffectEvent, useRef } from "react"
import { BuiltInAiRequestId } from "@/components/built-in-ai-request-id"
import { ModelIcon } from "@/components/llm-providers/model-icon"
import { useBuiltInAiModels } from "@/components/llm-providers/use-built-in-ai-models"
import ProviderIcon from "@/components/provider-icon"
import { useTheme } from "@/components/providers/theme-provider"
import { Button } from "@/components/ui/base-ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/base-ui/dropdown-menu"
import { anchoredToastManager } from "@/components/ui/base-ui/toast"
import { useTextToSpeech } from "@/hooks/use-text-to-speech"
import { ANALYTICS_FEATURE } from "@/types/analytics"
import { createFeatureUsageContext, trackFeatureAttempt } from "@/utils/analytics"
import { classifyResolvedProvider } from "@/utils/analytics-provider"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { PROVIDER_ITEMS } from "@/utils/constants/providers"
import { streamBackgroundText } from "@/utils/content-script/background-stream-client"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import {
  creditPackAction,
  isCreditPackAction,
  logInAction,
  upgradeAction,
} from "@/utils/error-action"
import { resolveGlossaryTerms } from "@/utils/glossary/active-matcher"
import { executeTranslate } from "@/utils/host/translate/execute-translate"
import { prepareTranslationText } from "@/utils/host/translate/text-preparation"
import { getTranslationDiagnostics } from "@/utils/hosted-ai/diagnostics"
import { TRANSLATION_HUB_REASONING_USE } from "@/utils/hosted-ai/reasoning"
import { getBuiltInAiRefusalKind } from "@/utils/hosted-ai/refusal"
import { getBuiltInAiRequestId } from "@/utils/hosted-ai/request-id"
import { i18n } from "@/utils/i18n"
import { getTranslatePromptFromConfig } from "@/utils/prompts/translate"
import { resolveProviderRefForCapability } from "@/utils/providers/provider-registry"
import { cn } from "@/utils/styles/utils"
import {
  selectedProviderIdsAtom,
  translateRequestAtom,
  translationCardExpandedStateAtom,
} from "../atoms"
import { TranslationHubSurfaceContext } from "../surface"

/**
 * The button a card's error leads with when Built-in AI refused it: log in for a guest,
 * upgrade for a spent pool, or the AI credit pack on Ultra, which has no plan above it.
 * The background picked between the last two, so the card keeps its pick and only names
 * itself as the feature. The card has room for the button, so it gets no dialog.
 */
export function getTranslationHubErrorAction(error: unknown): ErrorAction | undefined {
  switch (getBuiltInAiRefusalKind(error)) {
    case "logIn":
      return logInAction()
    case "upgrade": {
      const serverAction =
        typeof error === "object" && error !== null && "action" in error ? error.action : undefined
      if (!serverAction) {
        return undefined
      }
      return isCreditPackAction(serverAction)
        ? creditPackAction(
            "aiCredit",
            "extension_quota_exhausted",
            ANALYTICS_FEATURE.TRANSLATION_HUB,
          )
        : upgradeAction("extension_quota_exhausted", ANALYTICS_FEATURE.TRANSLATION_HUB)
    }
    default:
      return undefined
  }
}

interface TranslationCardProps {
  providerId: string
  isExpanded: boolean
  onExpandedChange: (expanded: boolean) => void
}

export function TranslationCard({
  providerId,
  isExpanded,
  onExpandedChange,
}: TranslationCardProps) {
  const { theme } = useTheme()
  const request = useAtomValue(translateRequestAtom)
  const language = useAtomValue(configFieldsAtomMap.language)
  const glossary = useAtomValue(configFieldsAtomMap.glossary)
  const ttsConfig = useAtomValue(configFieldsAtomMap.tts)
  const providersConfig = useAtomValue(configFieldsAtomMap.providersConfig)
  const [selectedProviderIds, setSelectedProviderIds] = useAtom(selectedProviderIdsAtom)
  const setExpandedById = useSetAtom(translationCardExpandedStateAtom)
  const surface = use(TranslationHubSurfaceContext)
  const { play, stop, isFetching, isPlaying } = useTextToSpeech(surface)

  const { models: builtInAiModels } = useBuiltInAiModels()
  const provider = resolveProviderRefForCapability(
    "pageTranslation",
    providersConfig,
    providerId,
    builtInAiModels,
  )
  const providerLogo =
    provider?.kind === "local" ? PROVIDER_ITEMS[provider.config.provider].logo(theme) : undefined

  // Track request IDs to ignore stale responses from slow providers
  const requestIdRef = useRef(0)
  const abortControllerRef = useRef<AbortController | null>(null)
  const copyButtonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => () => abortControllerRef.current?.abort(), [])

  const mutation = useMutation({
    mutationKey: ["translate", providerId],
    meta: { suppressToast: true },
    mutationFn: async (req: NonNullable<typeof request>) => {
      const myRequestId = ++requestIdRef.current
      abortControllerRef.current?.abort()
      const abortController = new AbortController()
      abortControllerRef.current = abortController

      return await trackFeatureAttempt(
        {
          ...createFeatureUsageContext(ANALYTICS_FEATURE.TRANSLATION_HUB, surface),
          ...classifyResolvedProvider(provider),
          char_count: req.inputText.length,
          target_language: req.targetLanguage,
        },
        async () => {
          if (!provider) throw new Error("Provider not found")

          const langConfig = {
            sourceCode: req.sourceLanguage,
            targetCode: req.targetLanguage,
            level: language.level,
          }
          const preparedText = prepareTranslationText(req.inputText)
          const glossaryTerms =
            provider.kind === "system" || isLLMProviderConfig(provider.config)
              ? (await resolveGlossaryTerms(preparedText, glossary.enabled, req.targetLanguage))
                  .terms
              : []
          if (abortController.signal.aborted) return undefined

          const promptResolver = async (targetLang: string, input: string) =>
            getTranslatePromptFromConfig(
              { customPromptsConfig: req.promptConfig },
              targetLang,
              input,
              { glossaryTerms },
            )

          let result: string
          if (provider.kind === "system") {
            const { systemPromptBlocks, prompt, diagnostics } = await promptResolver(
              LANGUAGE_ENGLISH_NAMES[req.targetLanguage],
              preparedText,
            )
            const response = await streamBackgroundText(
              {
                providerKind: "system",
                providerId: provider.id,
                requestId: getRandomUUID(),
                hostedFeature: "pageTranslation",
                builtInAiReasoningUse: TRANSLATION_HUB_REASONING_USE,
                instructions: systemPromptBlocks,
                prompt,
                builtInAiDiagnostics: getTranslationDiagnostics("pageTranslation", diagnostics, 1),
              },
              { signal: abortController.signal },
            )
            result = response.output.trim()
          } else {
            result = await executeTranslate(
              preparedText,
              langConfig,
              provider.config,
              promptResolver,
              {
                // Typed newlines are always meaningful, as in input translation.
                preserveLineBreaks: true,
                signal: abortController.signal,
              },
            )
          }

          // Ignore stale responses - return undefined to silently discard
          if (requestIdRef.current !== myRequestId) {
            return undefined
          }

          return result
        },
      )
    },
  })

  const requestTranslation = () => {
    if (request?.inputText.trim()) {
      stop()
      mutation.mutate(request)
    }
  }

  // Trigger translation when request changes
  const triggerTranslation = useEffectEvent(requestTranslation)

  useEffect(() => {
    triggerTranslation()
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the dependencies are re-run triggers, not values the effect body reads
  }, [request?.timestamp])

  const handleCopy = () => {
    if (mutation.data) {
      void navigator.clipboard.writeText(mutation.data)
      if (!copyButtonRef.current) return

      anchoredToastManager.add({
        data: { tooltipStyle: true },
        id: `translation-copy-${providerId}`,
        positionerProps: {
          anchor: copyButtonRef.current,
          sideOffset: 6,
        },
        title: i18n.t("translationHub.copiedToClipboard"),
      })
    }
  }

  const handleRemove = () => {
    stop()
    void setSelectedProviderIds(selectedProviderIds.filter((id) => id !== providerId))
    setExpandedById((prev) => {
      if (!(providerId in prev)) return prev

      const next = { ...prev }
      delete next[providerId]
      return next
    })
  }

  if (!provider) return null

  const hasContent = mutation.isError || (mutation.data !== undefined && mutation.data !== "")
  const errorAction = mutation.isError ? getTranslationHubErrorAction(mutation.error) : undefined
  const errorRequestId = mutation.isError ? getBuiltInAiRequestId(mutation.error) : undefined
  const speechAction = isFetching
    ? "speak.fetchingAudio"
    : isPlaying
      ? "action.playing"
      : "translationHub.speakTranslation"

  const handleSpeak = () => {
    if (isFetching || isPlaying) {
      stop()
    } else if (mutation.data) {
      // Use the target language's voice. Detecting the language instead can
      // mistake European for Brazilian Portuguese, and Cantonese for Mandarin.
      const targetLanguage = mutation.variables?.targetLanguage
      void play(
        mutation.data,
        ttsConfig,
        targetLanguage ? { language: { language: targetLanguage, source: "context" } } : undefined,
      ).catch(() => {})
    }
  }

  const canRetry = !mutation.isPending && Boolean(request?.inputText.trim())
  // Copy sits in the header, so a long result can be copied from anywhere in it: the
  // header stays in view while its card scrolls. It shows once there is a result, folded or
  // not.
  const canCopy = !mutation.isPending && !mutation.isError && Boolean(mutation.data)

  return (
    // `overflow-clip` rounds the corners like `overflow-hidden`, but doesn't make the card a
    // scroll container, which would keep its header from sticking to the page's view.
    <div className="overflow-clip rounded-lg border bg-card">
      {/* The header is the card's label: a tinted strip that names the provider and folds
          the card, with copy and a menu for retry and remove, so a narrow card has room for
          a long name. It sticks to the top of the view while its card scrolls under it, so
          its fill is opaque: the tint mixed with the card. */}
      <div
        className={cn(
          "sticky top-0 z-10 flex h-9 items-center gap-1 bg-[color-mix(in_oklab,var(--color-muted)_60%,var(--color-card))] pr-1 pl-2",
          hasContent && isExpanded && "border-b",
        )}
      >
        <button
          type="button"
          onClick={() => onExpandedChange(!isExpanded)}
          disabled={!hasContent}
          aria-expanded={hasContent ? isExpanded : undefined}
          title={
            hasContent
              ? i18n.t(isExpanded ? "translationHub.collapseCard" : "translationHub.expandCard")
              : undefined
          }
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default"
        >
          <IconChevronDown
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
              !isExpanded && "-rotate-90",
              !hasContent && "invisible",
            )}
          />
          {provider?.kind === "system" ? (
            <ModelIcon
              vendor={findHostedAiModel(builtInAiModels, provider.model)?.vendor}
              name={provider.name}
              theme={theme}
              textClassName="truncate text-[13px] font-medium"
            />
          ) : providerLogo ? (
            <ProviderIcon
              logo={providerLogo}
              name={provider.name}
              size="sm"
              textClassName="truncate text-[13px] font-medium"
            />
          ) : (
            <div className="flex h-5 w-5 items-center justify-center rounded bg-muted text-xs text-muted-foreground">
              ?
            </div>
          )}
        </button>
        {mutation.isPending && (
          <IconLoader2 className="mr-1.5 size-3.5 shrink-0 animate-spin text-muted-foreground" />
        )}
        {canCopy && (
          <Button
            ref={copyButtonRef}
            variant="ghost-secondary"
            size="icon-sm"
            onClick={handleCopy}
            title={i18n.t("translationHub.copyTranslation")}
            aria-label={i18n.t("translationHub.copyTranslation")}
          >
            <IconCopy className="size-3.5" />
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost-secondary"
                size="icon-sm"
                className="shrink-0"
                title={i18n.t("action.moreActions")}
                aria-label={i18n.t("action.moreActions")}
              />
            }
          >
            <IconDots className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-40">
            <DropdownMenuItem onClick={requestTranslation} disabled={!canRetry}>
              <IconRefresh />
              {i18n.t("translationHub.retryTranslation")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleRemove}>
              <IconX />
              {i18n.t("translationHub.deleteCard")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {hasContent && isExpanded && (
        // When a card's end is near the top of the view, its header stays stuck over it. The
        // scroll margin makes the browser scroll a focused button out from under the header
        // (36px) instead of leaving it there.
        <div className="px-3 pt-2.5 pb-3 [&_button]:scroll-mt-10">
          {mutation.isError ? (
            <div>
              <div className="mb-1 flex items-center gap-1.5 text-destructive">
                <IconAlertCircle className="size-4" />
                <span className="text-[13px] font-medium">
                  {i18n.t("translationHub.translationFailed")}
                </span>
              </div>
              <p className="text-sm break-words whitespace-pre-wrap text-muted-foreground">
                {mutation.error instanceof Error
                  ? mutation.error.message
                  : i18n.t("translationHub.translationFailedFallback")}
              </p>
              {errorRequestId && <BuiltInAiRequestId requestId={errorRequestId} className="mt-1" />}
              {errorAction && (
                <Button
                  size="sm"
                  variant="accent"
                  className="mt-2"
                  onClick={() => window.open(errorAction.url, "_blank", "noopener")}
                >
                  {errorAction.label}
                </Button>
              )}
            </div>
          ) : (
            <>
              <p
                key={mutation.data}
                className="animate-in text-base leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap duration-300 fade-in"
              >
                {mutation.data}
              </p>
              {/* Read aloud sits under the text, as in the selection popover. */}
              {!mutation.isPending && (
                <div className="mt-1 -mb-1.5 -ml-1.5 flex items-center">
                  <Button
                    variant="ghost-secondary"
                    size="icon-sm"
                    onClick={handleSpeak}
                    title={i18n.t(speechAction)}
                    aria-label={i18n.t(speechAction)}
                  >
                    {isFetching ? (
                      <IconLoader2 className="size-3.5 animate-spin" />
                    ) : isPlaying ? (
                      <IconPlayerStopFilled className="size-3.5" />
                    ) : (
                      <IconVolume className="size-3.5" />
                    )}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
