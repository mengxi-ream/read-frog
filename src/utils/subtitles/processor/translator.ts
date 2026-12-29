import type { SubtitlesFragment } from "../types"
import type {
  BackgroundStreamTextSerializablePayload,
  HostedAiTextStreamRoute,
} from "@/types/background-stream"
import type { Config } from "@/types/config/config"
import type { BatchQueueConfig } from "@/types/config/translate"
import type { SubtitlePromptContext } from "@/types/content"
import type { ErrorAction } from "@/utils/error-action"
import type { MatchedTerm } from "@/utils/glossary/types"
import type { PromptableProviderRef, SerializableProviderRef } from "@/utils/providers/provider-ref"
import type { ResolvedProviderRef } from "@/utils/providers/provider-registry"
import { LANGUAGE_ENGLISH_NAMES } from "@read-frog/definitions"
import { DEFAULT_PROVIDER_CONFIG, isLLMProviderConfig } from "@read-frog/providers"
import { toastManager } from "@/components/ui/base-ui/toast"
import { classifySerializedProvider } from "@/utils/analytics-provider"
import { getLocalConfig } from "@/utils/config/storage"
import { TRANSLATION_BATCH_SIZE } from "@/utils/constants/subtitles"
import { streamBackgroundText } from "@/utils/content-script/background-stream-client"
import { cleanText } from "@/utils/content/utils"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { resolveGlossaryTerms } from "@/utils/glossary/active-matcher"
import { trackGlossaryUsed } from "@/utils/glossary/analytics"
import { Sha256Hex } from "@/utils/hash"
import { prepareTranslationText } from "@/utils/host/translate/text-preparation"
import {
  normalizePromptContextValue,
  providerNeedsReselectTitle,
  toastProviderNeedsReselect,
} from "@/utils/host/translate/translate-text"
import { getBuiltInAiRefusalKind } from "@/utils/hosted-ai/refusal"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { getSubtitlesTranslatePrompt } from "@/utils/prompts/subtitles"
import {
  canProviderRefGenerateText,
  canResolvedProviderRefGenerateText,
  getProviderCacheIdentity,
  HostedAiProviderUnavailableError,
  serializeProviderRef,
} from "@/utils/providers/provider-ref"
import {
  isUsableProviderRef,
  resolveProviderRefForCapability,
} from "@/utils/providers/provider-registry"
import { getRequestErrorMetaChain } from "@/utils/request/retry-policy"

const log = createLogger("subtitles/processor/translator")

/**
 * One toast for the whole run, not one per batch: the provider is re-resolved
 * per ≤5-cue batch, and every batch of a video hits the same verdict.
 */
const SUBTITLES_HOSTED_UNAVAILABLE_TOAST_ID = "subtitles-hosted-unavailable"

/**
 * What the resolved provider is being asked to do. Line translation is the
 * capability the provider list is gated on, so any resolved provider can run
 * it; a summary or a recut is a generation, which only a promptable provider
 * can run — the resolution reports that as its own state instead of handing
 * out a ref the task can only throw on.
 */
export type SubtitlesTask = "lineTranslation" | "summary" | "segmentation"

/**
 * Line translation and the summary bill against `videoSubtitles`; segmentation
 * has its own route for the wider output budget, but `getHostedFeatureForRoute`
 * collapses it back onto the same status gate.
 */
const SUBTITLES_TASK_ROUTE: Record<SubtitlesTask, HostedAiTextStreamRoute> = {
  lineTranslation: "videoSubtitles",
  summary: "videoSubtitles",
  segmentation: "videoSubtitlesSegmentation",
}

/**
 * Our words for the status a provider failed with, which say what to do; its own message is
 * often long and in English. The status is read down the cause chain, as the retry policy
 * reads it: messaging turns the AI SDK's `APICallError` into a plain error, but keeps its
 * `statusCode`. OpenAI's empty balance is a 429 too, but the retry policy gives it no status
 * (an access denial), so it keeps OpenAI's words rather than "too many requests", which
 * would send the reader to wait.
 */
function getProviderStatusMessage(error: unknown): string | undefined {
  const chain = getRequestErrorMetaChain(error)
  switch (chain.find(({ statusCode }) => statusCode !== undefined)?.statusCode) {
    case 429:
      return i18n.t("subtitles.errors.aiRateLimited")
    case 401:
    case 403:
      return i18n.t("subtitles.errors.aiAuthFailed")
    case 500:
    case 502:
    case 503:
      return i18n.t("subtitles.errors.aiServiceUnavailable")
    default:
      return undefined
  }
}

function toFriendlyErrorMessage(error: unknown, providerRef: SerializableProviderRef): string {
  // Built-in AI's errors are Read Frog's own, and already say what to do.
  const statusMessage = providerRef.kind === "local" ? getProviderStatusMessage(error) : undefined
  if (statusMessage) {
    return statusMessage
  }

  const message = error instanceof Error ? error.message : String(error)

  if (message.includes("No Response") || message.includes("Empty response")) {
    return i18n.t("subtitles.errors.aiNoResponse")
  }

  return message
}

/**
 * Names the provider an error came from, as the user named it in settings: "OpenAI: You
 * exceeded your current quota…" is OpenAI's balance, not Read Frog's. Built-in AI is Read
 * Frog's own, and its errors already say so.
 */
function withProviderName(message: string, providerRef: SerializableProviderRef): string {
  return providerRef.kind === "local" ? `${providerRef.config.name}: ${message}` : message
}

export interface SubtitlesVideoContext {
  videoTitle: string
  videoDescription?: string | null
  subtitlesTextContent: string
  summary?: string | null
  /** Whether AI segmentation cut the lines: the switch as it was then, which it may not be now. */
  aiSegmentation?: boolean
}

/**
 * Which video a session belongs to, as far as caching is concerned: the
 * transcript itself, hashed the way the background keys the summary
 * (`getSubtitlesSummary`). Unlike the page's title and meta description, it
 * reads the same on every visit.
 */
function getSubtitlesTranscriptIdentity(subtitlesTextContent: string): string | undefined {
  const preparedText = cleanText(subtitlesTextContent)
  return preparedText ? Sha256Hex(preparedText) : undefined
}

export function buildSubtitlesSummaryContextHash(
  videoContext: Pick<SubtitlesVideoContext, "subtitlesTextContent">,
  providerRef?: SerializableProviderRef,
): string | undefined {
  const transcriptIdentity = getSubtitlesTranscriptIdentity(videoContext.subtitlesTextContent)
  if (!transcriptIdentity) {
    return undefined
  }

  return Sha256Hex(transcriptIdentity, providerRef ? getProviderCacheIdentity(providerRef) : "")
}

function normalizeSubtitlePromptContext(
  videoContext: SubtitlesVideoContext,
): SubtitlePromptContext {
  return {
    webTitle: normalizePromptContextValue(videoContext.videoTitle),
    webDescription: normalizePromptContextValue(videoContext.videoDescription),
    videoSummary: normalizePromptContextValue(videoContext.summary),
  }
}

async function buildSubtitleHashComponents(
  text: string,
  providerRef: SerializableProviderRef,
  partialLangConfig: {
    sourceCode: Config["language"]["sourceCode"]
    targetCode: Config["language"]["targetCode"]
  },
  enableAIContentAware: boolean,
  {
    subtitlesTextContent,
    aiSegmentation,
  }: Pick<SubtitlesVideoContext, "subtitlesTextContent" | "aiSegmentation">,
  glossaryTerms: readonly MatchedTerm[],
): Promise<string[]> {
  const preparedText = prepareTranslationText(text)
  const hashComponents = [
    preparedText,
    getProviderCacheIdentity(providerRef),
    partialLangConfig.sourceCode,
    partialLangConfig.targetCode,
  ]

  // Pure translate providers take no prompt; Built-in AI does, and so do local
  // LLMs, so both contribute the prompt to the cache key.
  if (providerRef.kind === "local" && !isLLMProviderConfig(providerRef.config)) {
    return hashComponents
  }

  const targetLangName = LANGUAGE_ENGLISH_NAMES[partialLangConfig.targetCode]
  // Hashed for the template and the glossary only, with the video context left
  // empty. That context is the page title, the meta description and the AI
  // summary, and none of it is stable across visits: the first two are read
  // from a DOM that differs between an in-app navigation and a reload (YouTube
  // keeps the previous page's description until a full load, and its title
  // trails the navigation), and the summary lands after the first cues are
  // already in flight. Keyed on them, rewatching after a refresh missed every
  // cue and paid for the whole video again (#2472). The request still carries
  // the real context; only the key leaves it out. Glossary terms are passed in
  // rather than resolved here, so the prompt this hash is taken over is built
  // from exactly the terms the request will carry.
  const { systemPrompt, prompt } = await getSubtitlesTranslatePrompt(targetLangName, preparedText, {
    isBatch: true,
    context: {},
    glossaryTerms,
  })
  hashComponents.push(systemPrompt, prompt)
  hashComponents.push(
    enableAIContentAware ? "enableAIContentAware=true" : "enableAIContentAware=false",
  )

  // The video, in place of the context above. The summary is a function of
  // the transcript and the provider, both already in the key, so dropping the
  // summary loses nothing a rewatch would need — and it also keeps this key
  // shared with the translated-subtitles download, which builds its context
  // without a description and only after the summary is ready.
  const transcriptIdentity = getSubtitlesTranscriptIdentity(subtitlesTextContent)
  if (transcriptIdentity) {
    hashComponents.push(`transcript:${transcriptIdentity}`)
  }

  // A line is translated in a batch with the lines around it, and those are other lines once AI
  // segmentation cuts them: a line cut in the middle of its sentence comes back holding words of
  // the next. Added only when on, so what is cached for everyone else is kept.
  if (aiSegmentation) {
    hashComponents.push("aiSegmentation=true")
  }

  return hashComponents
}

async function translateSingleSubtitle(
  text: string,
  langConfig: Config["language"],
  providerRef: SerializableProviderRef,
  enableAIContentAware: boolean,
  glossaryEnabled: boolean,
  videoContext: SubtitlesVideoContext,
): Promise<string> {
  const subtitlePromptContext = normalizeSubtitlePromptContext(videoContext)
  // Resolved once on the page, where the URL says which glossaries apply, and
  // then carried by the request — the background serves every tab at once.
  const { terms: glossaryTerms, revision: glossaryRevision } = await resolveGlossaryTerms(
    prepareTranslationText(text),
    glossaryEnabled,
    langConfig.targetCode,
  )
  trackGlossaryUsed(
    "videoSubtitles",
    glossaryTerms,
    langConfig.targetCode,
    classifySerializedProvider(providerRef),
  )
  const hashComponents = await buildSubtitleHashComponents(
    text,
    providerRef,
    { sourceCode: langConfig.sourceCode, targetCode: langConfig.targetCode },
    enableAIContentAware,
    videoContext,
    glossaryTerms,
  )

  return await sendMessage("enqueueSubtitlesTranslateRequest", {
    text,
    langConfig,
    providerRef,
    scheduleAt: Date.now(),
    hash: Sha256Hex(...hashComponents),
    webTitle: subtitlePromptContext.webTitle,
    webDescription: subtitlePromptContext.webDescription,
    summary: enableAIContentAware ? subtitlePromptContext.videoSummary : undefined,
    glossaryTerms,
    glossaryRevision,
  })
}

export type SubtitlesProviderResolution<
  Ref extends SerializableProviderRef = SerializableProviderRef,
> =
  | { status: "ok"; ref: Ref }
  | {
      status: "hostedUnavailable"
      message: string
      action?: ErrorAction
      error: HostedAiProviderUnavailableError
    }
  | { status: "notPromptable" }
  /** Gone or turned off (`isUsableProviderRef`): `provider` is what the id resolves to, if anything. */
  | { status: "unusable"; provider: ResolvedProviderRef | null }
  | { status: "none" }

/**
 * The subtitles provider is gone or turned off (`isUsableProviderRef`), here or on a synced
 * device. Every batch would fail the same way until the reader chooses again, so translation
 * holds rather than taking the cues for translated (`TranslationCoordinator`).
 */
export class SubtitlesProviderNeedsReselectError extends Error {
  override name = "SubtitlesProviderNeedsReselectError"
}

/** Reports without announcing, so callers can tell a plan/quota refusal from "nothing selected". */
export async function resolveSubtitlesProvider(
  config: Config,
  task: "lineTranslation",
): Promise<SubtitlesProviderResolution>
export async function resolveSubtitlesProvider(
  config: Config,
  task: "summary" | "segmentation",
): Promise<SubtitlesProviderResolution<PromptableProviderRef>>
export async function resolveSubtitlesProvider(
  config: Config,
  task: SubtitlesTask,
): Promise<SubtitlesProviderResolution>
export async function resolveSubtitlesProvider(
  config: Config,
  task: SubtitlesTask,
): Promise<SubtitlesProviderResolution> {
  const resolved = resolveProviderRefForCapability(
    "videoSubtitles",
    config.providersConfig,
    config.videoSubtitles.providerId,
  )
  // Missing or turned off: line translation asks for a new choice
  // (`translateSubtitles`), and the summary panel asks for a model.
  if (!isUsableProviderRef(resolved)) {
    return { status: "unusable", provider: resolved }
  }
  try {
    if (task !== "lineTranslation") {
      // A summary or a recut is a generation, but the subtitles provider list
      // is gated on the wider translate capability — so the default Microsoft
      // provider resolves here legally and then cannot be prompted. Refuse
      // before serializing: no ref a caller could misuse, and no doomed
      // hostedAi.status fetch for a provider that will never run the task.
      if (!canResolvedProviderRefGenerateText(resolved)) {
        return { status: "notPromptable" }
      }
      return { status: "ok", ref: await serializeProviderRef(resolved, SUBTITLES_TASK_ROUTE[task]) }
    }
    return { status: "ok", ref: await serializeProviderRef(resolved, SUBTITLES_TASK_ROUTE[task]) }
  } catch (error) {
    if (error instanceof HostedAiProviderUnavailableError) {
      return {
        status: "hostedUnavailable",
        message: error.message,
        action: error.action,
        error,
      }
    }
    // Nothing else is expected to throw here (serializeProviderRef already
    // fails open on an unreachable status endpoint). Keep degrading rather
    // than introducing a new throw into the render path, but leave a trace.
    log.warn("Provider ref resolution failed", { error })
    return { status: "none" }
  }
}

/**
 * Resolve the subtitles provider into a transportable ref. Capability-based so
 * Built-in AI — never a row in providersConfig — is reachable, and serialized
 * once per call so a whole run makes a single hostedAi.status fetch instead of
 * one per fragment.
 */
export async function resolveSubtitlesProviderRef(
  config: Config,
  task: "lineTranslation",
): Promise<SerializableProviderRef | null>
export async function resolveSubtitlesProviderRef(
  config: Config,
  task: "summary" | "segmentation",
): Promise<PromptableProviderRef | null>
export async function resolveSubtitlesProviderRef(
  config: Config,
  task: SubtitlesTask,
): Promise<SerializableProviderRef | null> {
  return announceSubtitlesProviderResolution(await resolveSubtitlesProvider(config, task))
}

/** The ref a resolution gave, or null after saying why there is none where that matters. */
function announceSubtitlesProviderResolution(
  resolution: SubtitlesProviderResolution,
): SerializableProviderRef | null {
  if (resolution.status === "hostedUnavailable") {
    // Silence here is indistinguishable from "these lines have no translation".
    const { action } = resolution
    toastManager.add({
      type: "error",
      title: resolution.message,
      id: SUBTITLES_HOSTED_UNAVAILABLE_TOAST_ID,
      // A guest's refusal carries a log-in button, and a spent pool below Ultra an upgrade.
      ...(action && {
        actionProps: {
          children: action.label,
          onClick: () => {
            toastManager.close(SUBTITLES_HOSTED_UNAVAILABLE_TOAST_ID)
            void sendMessage("openPage", { url: action.url, active: true })
          },
        },
      }),
    })
    return null
  }
  // notPromptable degrades silently: unlike a hosted denial (something the
  // user was refused), it is a configuration state the pre-flight UI explains.
  return resolution.status === "ok" ? resolution.ref : null
}

/**
 * Whether the subtitles provider is an AI (an LLM or Built-in AI) rather than a translation
 * service. Not one that is turned off: it serves nothing (`resolveSubtitlesProvider`).
 */
export function isSubtitlesProviderAi(config: Config): boolean {
  const resolved = resolveProviderRefForCapability(
    "videoSubtitles",
    config.providersConfig,
    config.videoSubtitles.providerId,
  )
  return isUsableProviderRef(resolved) && canResolvedProviderRefGenerateText(resolved)
}

/**
 * Whether a line about to show without its translation gets a Microsoft one meanwhile: only
 * an AI provider is slow enough to need it, and only while the config has Microsoft
 * Translator enabled, as a provider that is off or missing serves no feature. The Options
 * page has no switch for it, but an imported or synced config can have it off.
 */
export function shouldUseMachinePlaceholder(config: Config): boolean {
  return (
    isSubtitlesProviderAi(config) &&
    config.providersConfig.some(
      (provider) => provider.provider === "microsoft-translate" && provider.enabled,
    )
  )
}

/**
 * How many cues one translation pass may take. Only a provider on the batch
 * queue (the same rule as the background's `shouldUseBatchQueue`) packs them
 * into one request, so the AI batch limits apply to it alone; any other
 * provider sends one request per cue and keeps the fixed group size.
 */
export function getSubtitlesPassLimits(config: Config): BatchQueueConfig {
  if (isSubtitlesProviderAi(config)) {
    return config.videoSubtitles.batchQueueConfig
  }
  return {
    maxItemsPerBatch: TRANSLATION_BATCH_SIZE,
    maxCharactersPerBatch: Number.POSITIVE_INFINITY,
  }
}

const MACHINE_PLACEHOLDER_PROVIDER_REF: SerializableProviderRef = {
  kind: "local",
  config: DEFAULT_PROVIDER_CONFIG["microsoft-translate"],
}

/**
 * A Microsoft translation of one line, shown while the AI's is on its way. It
 * takes no prompt, so it is cached under the key a Microsoft subtitles provider
 * would use, apart from the AI's: the key holds the provider.
 */
export async function translateSubtitleWithMachine(text: string): Promise<string> {
  const config = await getLocalConfig()
  if (!config) {
    return ""
  }
  const langConfig = config.language
  const hashComponents = await buildSubtitleHashComponents(
    text,
    MACHINE_PLACEHOLDER_PROVIDER_REF,
    { sourceCode: langConfig.sourceCode, targetCode: langConfig.targetCode },
    false,
    { subtitlesTextContent: "" },
    [],
  )
  return await sendMessage("translateSubtitleWithMachine", {
    text,
    langConfig,
    hash: Sha256Hex(...hashComponents),
  })
}

export async function fetchSubtitlesSummary(
  videoContext: SubtitlesVideoContext,
  configOverride?: Config,
  providerRef?: PromptableProviderRef | null,
): Promise<string | null> {
  // Tri-state ref: a session that already resolved and narrowed its ref passes
  // it through — re-resolving could mint a different cache identity mid-session
  // and costs a second hostedAi.status round trip. `null` means the session
  // narrowed to "no promptable provider": skip outright, no message. Omitted
  // means "resolve here" (standalone callers).
  if (providerRef === null) {
    return null
  }

  const config = configOverride ?? (await getLocalConfig())
  if (!config?.pageTranslation.enableAIContentAware) {
    return null
  }

  const ref = providerRef ?? (await resolveSubtitlesProviderRef(config, "summary"))
  if (!ref) {
    return null
  }

  if (!videoContext.videoTitle || !videoContext.subtitlesTextContent) {
    return null
  }

  return await sendMessage("getSubtitlesSummary", {
    videoTitle: videoContext.videoTitle,
    subtitlesContext: videoContext.subtitlesTextContent,
    providerRef: ref,
  })
}

/**
 * A batch every line of which failed is thrown, as is one Built-in AI refused any line of.
 * Lines that failed while the rest came back come back with no translation, and
 * `onLinesFailed` gets them, with the error the first of them failed with.
 */
export async function translateSubtitles(
  fragments: SubtitlesFragment[],
  videoContext: SubtitlesVideoContext,
  configOverride?: Config,
  onLinesFailed?: (lines: SubtitlesFragment[], error: Error) => void,
): Promise<SubtitlesFragment[]> {
  const config = configOverride ?? (await getLocalConfig())
  if (!config) {
    return fragments.map((f) => ({ ...f, translation: "" }))
  }

  // A guest or a spent pool is thrown rather than blanked: the cues stay untranslated
  // instead of passing as translated, and the caller asks to log in, upgrade or buy a credit
  // pack.
  const resolution = await resolveSubtitlesProvider(config, "lineTranslation")
  if (resolution.status === "hostedUnavailable" && getBuiltInAiRefusalKind(resolution.error)) {
    throw resolution.error
  }
  const providerRef = announceSubtitlesProviderResolution(resolution)
  // Any other refusal, such as a model the status says can't run now, is told in the toast,
  // which can offer another model, and thrown all the same: blanked, the cues would pass as
  // translated, and nothing short of a reload would ask for them again.
  if (resolution.status === "hostedUnavailable") {
    throw resolution.error
  }
  // Gone or turned off: it asks for a new choice, as page and input translation do, and is
  // thrown for the same reason. Blanked, the cues would pass as translated, and choosing
  // again would not bring them back.
  if (resolution.status === "unusable") {
    toastProviderNeedsReselect(resolution.provider)
    throw new SubtitlesProviderNeedsReselectError(providerNeedsReselectTitle(resolution.provider))
  }
  if (!providerRef) {
    return fragments.map((f) => ({ ...f, translation: "" }))
  }

  const langConfig = config.language
  const enableAIContentAware = config.pageTranslation.enableAIContentAware

  const translationPromises = fragments.map((fragment) =>
    translateSingleSubtitle(
      fragment.text,
      langConfig,
      providerRef,
      enableAIContentAware,
      config.glossary.enabled,
      videoContext,
    ),
  )

  const results = await Promise.allSettled(translationPromises)

  // If all translations failed, throw with friendly error message. So does a batch any
  // cue of which Built-in AI refused, so it is tried again rather than kept as blank.
  // The cause keeps the error's code for whoever classifies it.
  const rejections = results.filter((r): r is PromiseRejectedResult => r.status === "rejected")
  const batchError = (reason: unknown) =>
    new Error(withProviderName(toFriendlyErrorMessage(reason, providerRef), providerRef), {
      cause: reason,
    })
  const refusal = rejections.find((r) => getBuiltInAiRefusalKind(r.reason))
  if (refusal || (rejections.length === results.length && results.length)) {
    throw batchError((refusal ?? rejections[0]!).reason)
  }
  // Lines that failed while the rest came back: the caller may send them again.
  if (rejections.length > 0) {
    const failed = fragments.filter((_fragment, index) => results[index]!.status === "rejected")
    onLinesFailed?.(failed, batchError(rejections[0]!.reason))
  }

  return fragments.map((fragment, index) => {
    const result = results[index]
    return {
      ...fragment,
      translation: result!.status === "fulfilled" ? result!.value : "",
    }
  })
}

export interface StreamSubtitleLineOptions {
  /** Called with the cumulative translation as it streams in. */
  onPartial?: (partial: string) => void
  /** Aborts the stream, so a superseded live-caption request stops spending the provider. */
  signal?: AbortSignal
}

/**
 * Streaming single-line translation for live captions. An LLM provider (local or
 * built-in) streams its translation in, reported through `onPartial`, so a forming
 * caption line fills as it is generated instead of appearing whole; a pure machine
 * translator has no stream and falls back to the one-shot path. The result is cached
 * under the same key the batched path uses, so a streamed line and a later committed
 * line reuse each other, and a cache hit returns at once without a stream. Returns
 * null when there is no usable provider.
 */
export async function streamTranslateSubtitleLine(
  text: string,
  videoContext: SubtitlesVideoContext,
  { onPartial, signal }: StreamSubtitleLineOptions = {},
  configOverride?: Config,
): Promise<string | null> {
  const config = configOverride ?? (await getLocalConfig())
  if (!config) {
    return null
  }
  const providerRef = await resolveSubtitlesProviderRef(config, "lineTranslation")
  if (!providerRef) {
    return null
  }

  // A pure machine translator returns in one shot — no stream. The one-shot path caches
  // under the same key, so live captions and recorded subtitles keep sharing translations.
  if (!canProviderRefGenerateText(providerRef)) {
    const [fragment] = await translateSubtitles([{ text, start: 0, end: 0 }], videoContext, config)
    return fragment?.translation ?? ""
  }

  const langConfig = config.language
  const preparedText = prepareTranslationText(text)
  if (preparedText === "") {
    return ""
  }

  const { terms: glossaryTerms } = await resolveGlossaryTerms(
    preparedText,
    config.glossary.enabled,
    langConfig.targetCode,
  )
  const hash = Sha256Hex(
    ...(await buildSubtitleHashComponents(
      text,
      providerRef,
      { sourceCode: langConfig.sourceCode, targetCode: langConfig.targetCode },
      config.pageTranslation.enableAIContentAware,
      videoContext,
      glossaryTerms,
    )),
  )

  const cached = await sendMessage("getCachedSubtitleTranslation", { hash })
  if (cached) {
    onPartial?.(cached)
    return cached
  }

  const targetLangName = LANGUAGE_ENGLISH_NAMES[langConfig.targetCode]
  const { systemPrompt, prompt } = await getSubtitlesTranslatePrompt(targetLangName, preparedText, {
    context: normalizeSubtitlePromptContext(videoContext),
    glossaryTerms,
  })

  const payload: BackgroundStreamTextSerializablePayload =
    providerRef.kind === "system"
      ? {
          providerKind: "system",
          providerId: providerRef.providerId,
          builtInAiReasoning: providerRef.reasoning,
          requestId: getRandomUUID(),
          hostedFeature: "videoSubtitles",
          instructions: systemPrompt,
          prompt,
        }
      : {
          providerKind: "local",
          providerId: providerRef.config.id,
          providerConfig: providerRef.config,
          instructions: systemPrompt,
          prompt,
        }

  const snapshot = await streamBackgroundText(payload, {
    signal,
    onChunk: (chunk) => onPartial?.(chunk.output.trim()),
  })
  const translation = snapshot.output.trim()
  if (translation) {
    await sendMessage("saveSubtitleTranslation", { hash, translation })
  }
  return translation
}
