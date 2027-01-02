import type { LanguageTag } from "@read-frog/definitions"
import type { FeatureUsageContext } from "@/types/analytics"
import type { Config } from "@/types/config/config"
import type { BuiltInAiRefusalPromptOptions } from "@/utils/content-runtime/built-in-ai-prompt"
import type {
  TranslationOnlySwapItem,
  TranslationOnlySwapRecord,
} from "@/utils/host/translate/core/translation-state"
import { isBuiltInAiProviderId, MICROSOFT_TRANSLATE_PROVIDER_ID } from "@read-frog/providers"
import debounce from "debounce"
import { toastManager } from "@/components/ui/base-ui/toast"
import { ANALYTICS_FEATURE, ANALYTICS_SURFACE } from "@/types/analytics"
import { createFeatureUsageContext, trackFeatureUsed } from "@/utils/analytics"
import { classifyFailureReason } from "@/utils/analytics-failure-reason"
import { classifyResolvedProvider } from "@/utils/analytics-provider"
import { getLocalConfig } from "@/utils/config/storage"
import {
  CONTENT_WRAPPER_CLASS,
  REACT_SHADOW_HOST_CLASS,
  SPINNER_CLASS,
  TRANSLATION_ERROR_CONTAINER_CLASS,
} from "@/utils/constants/dom-labels"
import {
  GIANT_PARAGRAPH_MAX_SPLIT_DEPTH,
  GIANT_PARAGRAPH_SPLIT_MIN_VIEWPORT_PX,
  GIANT_PARAGRAPH_SPLIT_VIEWPORT_MULTIPLIER,
  GIANT_SPLIT_STRANDED_TEXT_MAX_UNITS,
} from "@/utils/constants/translate"
import { promptForBuiltInAiRefusal } from "@/utils/content-runtime/built-in-ai-prompt"
import {
  clearAppliedDocumentTitleTranslation,
  setAppliedDocumentTitleTranslation,
} from "@/utils/content/document-title"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { isFeatureOn } from "@/utils/features"
import { isGuideStepUrl } from "@/utils/guide/guide-url"
import {
  hasNoWalkAncestor,
  isHTMLElement,
  isTextNode,
  isWalkBlockedElement as isWalkBlockedElementFilter,
} from "@/utils/host/dom/filter"
import { deepQueryAllSelector, deepQueryTopLevelSelector } from "@/utils/host/dom/find"
import { isLatexmlTextBoxReflowRecord } from "@/utils/host/dom/latexml-text-box"
import {
  canSplitGiantWithoutStrandingOwnText,
  walkAndLabelElement,
  walkAndLabelElementChunked,
} from "@/utils/host/dom/traversal"
import { carryTranslationsAcrossRewrite } from "@/utils/host/translate/core/translation-carry"
import {
  collectSourceTextBeforeSwaps,
  findEnclosingBilingualLayoutSource,
  findStaleBilingualLayoutSource,
  findStaleTranslationOnlyAnchor,
  getBilingualTranslationStateForSource,
  getBilingualTranslationStateForWrapper,
  getTranslationOnlyAnchorState,
  getVirtualParagraphGroupForSource,
  holdsSwappedText,
  markExtensionDrivenCharacterData,
  refreshTranslationOnlySwapRecordExpectedText,
  showsFinishedTranslation,
  wasCharacterDataChangeExtensionDriven,
  wasNodeRemovedByExtension,
} from "@/utils/host/translate/core/translation-state"
import { canSplitParagraphIntoDescendants } from "@/utils/host/translate/dom/paragraph-segmentation"
import {
  disposeVirtualParagraphGroup,
  removeTranslatedWrapperWithRestore,
  restoreTranslationOnlySwapsForAnchor,
} from "@/utils/host/translate/dom/translation-cleanup"
import {
  collectGapTextNodes,
  collectSourceTextNodes,
} from "@/utils/host/translate/dom/translation-text-swap"
import {
  removeAllTranslatedWrapperNodes,
  translateNodes,
  translateNodesBilingualMode,
  translateWalkedElement,
} from "@/utils/host/translate/node-manipulation"
import { endParagraphDiagnosisSession } from "@/utils/host/translate/paragraph-diagnosis"
import { validateTranslationConfigAndToast } from "@/utils/host/translate/translate-text"
import { translateTextForPageTitle } from "@/utils/host/translate/translate-variants"
import {
  beginPageTranslationSession,
  claimPageTranslationRequestFailure,
  endPageTranslationSession,
  onPageTranslationRequestFailed,
  setPageTranslationSessionProviderRef,
} from "@/utils/host/translate/translation-session"
import { cleanupNodeSiteRuleCSSIfUnused } from "@/utils/host/translate/ui/node-site-rule-css"
import { cancelSpinnerAnimation } from "@/utils/host/translate/ui/spinner"
import { ensureSiteRuleCSS, removeSiteRuleCSS } from "@/utils/host/translate/ui/style-injector"
import { getOrCreateWebPageContext } from "@/utils/host/translate/webpage-context"
import { readHostedAiReasoningChoice } from "@/utils/hosted-ai/models"
import { getBuiltInAiRefusalKind } from "@/utils/hosted-ai/refusal"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import {
  canResolvedProviderRefGenerateText,
  checkProviderAvailability,
  getPageTranslationProviderId,
  resolvePageTranslationProvider,
  resolvePageTranslationProviderOrNull,
  setPageTranslationProviderIdOverride,
} from "@/utils/providers/provider-ref"
import { removeReactShadowHost } from "@/utils/react-shadow-host/create-shadow-host"
import { isTranslationCancelledError } from "@/utils/request/cancellation"
import { createWorkPacer } from "@/utils/scheduler"
import { getDocumentSiteRule } from "@/utils/site-rules/effective"

const log = createLogger("content-runtime/host/translation-control/page-translation")

type SimpleIntersectionOptions = Omit<IntersectionObserverInit, "threshold"> & {
  threshold?: number
}

type DebouncedRetry = (() => void) & { clear: () => void }

/** Automatic translation starts on its own; any other start is someone asking for it. */
function isUserStarted(
  analyticsContext: FeatureUsageContext<"page_translation"> | undefined,
): boolean {
  return analyticsContext?.surface !== ANALYTICS_SURFACE.PAGE_AUTO
}

/**
 * How page translation asks someone Built-in AI refused to log in, upgrade or buy a credit
 * pack. A start someone made gets the dialog. Automatic translation runs on every page
 * someone opens, so it gets the dialog only for the first spent pool of a browser session,
 * which the background keeps track of, and a toast with the same button after that; a
 * guest's automatic translation keeps to the toast with its log-in button.
 */
function getPagePromptOptions(
  analyticsContext: FeatureUsageContext<"page_translation"> | undefined,
): Pick<
  BuiltInAiRefusalPromptOptions,
  "feature" | "analyticsFeature" | "trigger" | "mayOpenDialog"
> {
  const userStarted = isUserStarted(analyticsContext)
  return {
    feature: "pageTranslation",
    analyticsFeature: ANALYTICS_FEATURE.PAGE_TRANSLATION,
    trigger: userStarted ? "user" : "auto",
    ...(!userStarted && {
      mayOpenDialog: async (kind) =>
        kind === "upgrade" && (await sendMessage("claimBuiltInAiAutoPrompt")),
    }),
  }
}

interface RetranslationBudget {
  windowStart: number
  passes: number
}

interface RetranslatedText {
  text: string
  /** Passes for which only its numbers had changed. */
  numberOnlyPasses: number
  sentAt: number
}

/** Digits and the signs in front of them: all that a live price, clock or counter rewrites. */
const NUMBER_CHARACTERS = /[\p{Nd}+\-\u2212]/gu
/**
 * A number as a page writes it, such as -5, 97,123.45 or 12:05:33, and the sign of a number
 * that stands apart from its digits, with a currency mark or a space between, as in
 * +$1.23. The cap takes that sign for part of the number (NUMBER_CHARACTERS), so a flip of
 * it has to pair off as the digits do, or the new figure can't be written into the
 * translation (`restoreRewrittenSwaps`). The cap takes every other sign for one too, the
 * hyphen of 24-hour included, but those are left out here: a sign that flips would then
 * pair with them as well, and nothing could be written.
 */
const NUMBER = /[+\-\u2212]?\p{Nd}+(?:[.,:]\p{Nd}+)*|[+\-\u2212](?=[\s\p{Sc}]*\p{Nd})/gu
/**
 * NUMBER_CHARACTERS in a row, of any length, with the marks that join them. Two texts that
 * `changedOnlyInNumbers` takes for the same have these in the same places, so they read the
 * same without them (`wordsOf`). Every sign is in one, a hyphen between words too.
 */
const NUMBER_RUN = new RegExp(
  `${NUMBER_CHARACTERS.source}+(?:[.,:]${NUMBER_CHARACTERS.source}+)*`,
  "gu",
)

function changedOnlyInNumbers(before: string, after: string): boolean {
  return (
    before !== after &&
    before.replace(NUMBER_CHARACTERS, "0") === after.replace(NUMBER_CHARACTERS, "0")
  )
}

/**
 * Adds to `pairs` each number of `before` with the one in its place in `after`. False when
 * they don't line up, or a number already paired would get another.
 */
function pairNumbers(before: string, after: string, pairs: Map<string, string>): boolean {
  const old = before.match(NUMBER) ?? []
  const next = after.match(NUMBER) ?? []
  if (old.length !== next.length) return false
  return old.every((number, index) => {
    const paired = pairs.get(number)
    pairs.set(number, next[index]!)
    return paired === undefined || paired === next[index]
  })
}

function replaceNumbers(
  text: string,
  pairs: ReadonlyMap<string, string>,
  replaced?: Map<string, number>,
): string {
  return text.replace(NUMBER, (number) => {
    const next = pairs.get(number) ?? number
    if (next !== number) replaced?.set(number, (replaced.get(number) ?? 0) + 1)
    return next
  })
}

/** Whether a translation of `source` is registered, so a change to it marks it stale. */
function hasRegisteredTranslation(source: HTMLElement): boolean {
  return Boolean(
    getBilingualTranslationStateForSource(source) ??
    getVirtualParagraphGroupForSource(source) ??
    getTranslationOnlyAnchorState(source),
  )
}

/** What `text` says besides its numbers, whatever their length. */
function wordsOf(text: string): string {
  return text.replace(NUMBER_RUN, "").trim()
}

/** Whether `node` stands in an element inside `source` that has a swap of its own. */
function isInSwappedUnit(node: Node, source: HTMLElement): boolean {
  for (let unit = node.parentElement; unit && unit !== source; unit = unit.parentElement) {
    if (getTranslationOnlyAnchorState(unit)) return true
  }
  return false
}

/**
 * Whether the swap of an element around `unit` has taken all of `unit`'s text. An element
 * the site adds is walked and observed as a unit of its own, and so is one it puts in place
 * of another: a keyed re-mount of the price, or innerHTML written with markup. By the time
 * the observer reports that one, the paragraph's swap may have its text, taken in at the
 * number cap (`adoptReplacedSwapNodes`) or by a pass that landed first. Translating it then
 * would undo that swap, since a run's translation starts by putting back every swap it
 * touches, and translate at most this element. A bare number is not sent at all
 * (`isNumericContent`); a price with a currency mark, a percentage or a clock is, by
 * itself, each time the site re-creates it. Either way the paragraph would stay in the
 * source language, with nothing to mark it stale.
 */
function isCoveredByEnclosingSwap(unit: HTMLElement): boolean {
  let texts: Text[] | undefined
  for (let parent = unit.parentElement; parent; parent = parent.parentElement) {
    const swaps = getTranslationOnlyAnchorState(parent)?.swaps
    if (!swaps?.length) continue
    texts ??= collectSourceTextNodes([unit])
    const taken = new Set<Node>(swaps.flatMap((record) => record.items.map((item) => item.node)))
    if (texts.length > 0 && texts.every((text) => taken.has(text))) return true
  }
  return false
}

/**
 * Whether the swaps of a translationOnly `source` cover all it says now: each text node in
 * a swap's run, or directly in the source, holds its swap or the words its swap found
 * there, and one no swap took has no words. Words the site has added since, to a node the
 * swap left as it was (a price in an element of its own) or in a text node of their own,
 * have no translation, and the number cap alone never asks for one: it compares with the
 * text last sent, which had those words whether or not that pass landed. An element the
 * site adds is walked as a unit of its own, so its text is not this source's to cover:
 * directly in the source it is in no run, and inside a run it is passed over once it has
 * its swap. In a source held back (`findHeldSource`) it is not walked, and one directly in
 * the source is missed. In a container cut into blank-line units only the runs count: the
 * units left as they were are text directly in it too, and a pass over one starts over
 * (`maybeTranslateVirtualUnitRuns`), so no swap there is older than the text last sent. A
 * source without swaps, as in bilingual mode, has nothing to check.
 */
function swapsCoverText(source: HTMLElement): boolean {
  const anchor = getTranslationOnlyAnchorState(source)
  if (!anchor) return true
  const items = new Map<Node, TranslationOnlySwapItem>(
    anchor.swaps.flatMap((record) => record.items.map((item) => [item.node, item] as const)),
  )
  const runNodes = new Set<Node>(anchor.swaps.flatMap((record) => record.runNodes))
  const ownNodes = [...source.childNodes].filter(
    (node) => runNodes.has(node) || (isTextNode(node) && anchor.virtualGeneration === undefined),
  )
  return collectSourceTextNodes(ownNodes, (node) => items.has(node)).every((node) => {
    const item = items.get(node)
    return item
      ? holdsSwappedText(item) || wordsOf(item.originalValue) === wordsOf(node.data)
      : wordsOf(node.data) === "" || isInSwappedUnit(node, source)
  })
}

/**
 * Whether IntersectionObserver can see `element` at all. A `display: contents`
 * element generates no box: its rect is 0×0 and the observer reports it once
 * as not intersecting, then never again.
 */
function hasBox(element: Element): boolean {
  return element.getClientRects().length > 0
}

/**
 * The boxes a box-less element is rendered through: its nearest descendants
 * that have a box, reached through box-less descendants only, shadow roots
 * included (a `display: contents` custom element renders its shadow tree).
 */
function collectRenderedBoxes(element: Element, boxes: Element[] = []): Element[] {
  for (const child of [...element.children, ...(element.shadowRoot?.children ?? [])]) {
    if (hasBox(child)) boxes.push(child)
    else collectRenderedBoxes(child, boxes)
  }
  return boxes
}

/** The parent element, continuing from the top of a shadow root to its host. */
function parentElementAcrossShadow(element: Element): Element | null {
  const root = element.getRootNode()
  return element.parentElement ?? (root instanceof ShadowRoot ? root.host : null)
}

/** `container.contains(element)`, counting the shadow trees under `container`. */
function containsAcrossShadow(container: Element, element: Element): boolean {
  for (
    let current: Element | null = element;
    current;
    current = parentElementAcrossShadow(current)
  ) {
    if (current === container) return true
  }
  return false
}

/**
 * A shadow root's records by the top-level element they happened in. `null`
 * holds the records with no top-level element to gate on: those on the root
 * itself, on its top-level text and comment nodes, and on nodes no longer in it.
 */
function groupByTopLevelChild(
  root: ShadowRoot,
  records: MutationRecord[],
): Map<HTMLElement | null, MutationRecord[]> {
  const groups = new Map<HTMLElement | null, MutationRecord[]>()
  for (const record of records) {
    let node: Node | null = record.target
    while (node && node.parentNode !== root) node = node.parentNode
    const child = node && isHTMLElement(node) ? node : null
    const group = groups.get(child)
    if (group) group.push(record)
    else groups.set(child, [record])
  }
  return groups
}

/**
 * Whether `element` is box-less because it, or an ancestor below its nearest
 * rendered one, is `display: none`: a closed menu a site rule opened to the
 * walk (`walkHiddenSelectors`), where it gets a box of its own once the site
 * shows it. A `display: contents` element never gets one, open or closed, so
 * it does not count.
 */
function isInHiddenRegion(element: Element): boolean {
  if (window.getComputedStyle(element).display === "contents") return false
  for (
    let current: Element | null = element;
    current && !hasBox(current);
    current = parentElementAcrossShadow(current)
  ) {
    if (window.getComputedStyle(current).display === "none") return true
  }
  return false
}

/**
 * The box a box-less element's content is laid out in: its nearest ancestor
 * that has a box, through shadow roots (a plain-text unit at the top of one is
 * laid out in its host).
 */
function findLayoutBox(element: Element): Element | null {
  for (
    let ancestor = parentElementAcrossShadow(element);
    ancestor;
    ancestor = parentElementAcrossShadow(ancestor)
  ) {
    if (hasBox(ancestor)) return ancestor
  }
  return null
}

/**
 * How tall everything laid out in `box` is. A scroll container's own box is
 * only its viewport, but all the units inside it are taken together when it
 * intersects, so its scroll extent is what has to fit a split-sized unit.
 */
function layoutExtent(box: Element): number {
  return Math.max(box.getBoundingClientRect().height, box.scrollHeight)
}

/**
 * Height used by the giant-unit split. A box-less unit is measured across the
 * boxes it renders through, counting what each lays out (a scrolling list
 * inside it holds its whole history); its own 0×0 rect would let a tall one
 * pass as short and translate whole on the first intersection (#1881). Units
 * with a box keep their own height, zero included.
 */
function renderedHeight(unit: HTMLElement): number {
  const { height } = unit.getBoundingClientRect()
  if (height > 0 || hasBox(unit)) return height

  let top = Infinity
  let bottom = -Infinity
  for (const box of collectRenderedBoxes(unit)) {
    const rect = box.getBoundingClientRect()
    top = Math.min(top, rect.top)
    bottom = Math.max(bottom, rect.top + layoutExtent(box))
  }
  return bottom > top ? bottom - top : 0
}

/** The tallest unit translated in one go; taller ones are split first (#1881). */
function maxUnitHeight(): number {
  return (
    Math.max(window.innerHeight, GIANT_PARAGRAPH_SPLIT_MIN_VIEWPORT_PX) *
    GIANT_PARAGRAPH_SPLIT_VIEWPORT_MULTIPLIER
  )
}

/** The same cap across, for content laid out side by side. */
function maxUnitWidth(): number {
  return (
    Math.max(window.innerWidth, GIANT_PARAGRAPH_SPLIT_MIN_VIEWPORT_PX) *
    GIANT_PARAGRAPH_SPLIT_VIEWPORT_MULTIPLIER
  )
}

/**
 * Whether everything laid out in `box` may be taken in one go when it
 * intersects. Its scroll extent counts in both directions: a short list can
 * hold a long history, and a narrow one a long row.
 */
function layoutFitsSplitCap(box: Element): boolean {
  const rect = box.getBoundingClientRect()
  return (
    layoutExtent(box) <= maxUnitHeight() && Math.max(rect.width, box.scrollWidth) <= maxUnitWidth()
  )
}

interface IPageTranslationManager {
  /**
   * Indicates whether the page translation is currently active
   */
  readonly isActive: boolean

  /**
   * Starts the automatic page translation functionality
   * Registers observers, touch triggers and set storage
   */
  start: (analyticsContext?: FeatureUsageContext<"page_translation">) => Promise<void>

  /**
   * Stops the automatic page translation functionality
   * Cleans up all observers and removes translated content and set storage.
   * Pass `userInitiated` when the stop comes from a user surface (shortcut,
   * touch gesture, popup/floating-button toggle) so the background records
   * the refusal and auto-translation stops re-enabling the page (#2011).
   */
  stop: (options?: { userInitiated?: boolean }) => void

  /**
   * Re-resolves the site rule for the current URL and swaps injected CSS in
   * place. Called on same-origin in-document route changes, where the live
   * session and wrappers stay mounted and the MutationObserver walks the new
   * route's DOM under the new URL's rule.
   *
   * Known tradeoff: site rules are path-scoped in more than CSS (selectors,
   * thresholds), and DOM that persists unchanged across the route keeps the
   * walk decisions made under the previous URL's rule. Accepted — the
   * alternative is the tear-down/re-walk flash this method exists to avoid.
   */
  refreshSiteRuleCSS: () => Promise<void>

  /**
   * Applies the "translate tab title" switch to a running session in place:
   * off puts the page's own title back, on translates it. Body translations
   * stay mounted either way.
   */
  setTitleTranslationEnabled: (enabled: boolean) => void

  /**
   * Registers page translation triggers
   */
  registerPageTranslationTriggers: () => () => void
}

export class PageTranslationManager implements IPageTranslationManager {
  private static readonly MAX_DURATION = 500
  private static readonly MOVE_THRESHOLD = 30 * 30
  /** Max synchronous passes of the retranslation loop per invocation. */
  private static readonly MAX_REFRESH_PASSES = 3
  /** Rolling budget: at most MAX_PASSES_PER_WINDOW passes per source per window. */
  private static readonly RETRANSLATE_WINDOW_MS = 10_000
  private static readonly MAX_PASSES_PER_WINDOW = 6
  /**
   * Retranslations a source gets for changes to its numbers alone, not counting its first
   * retranslation, which has no earlier text to compare with. After that it keeps the
   * translation it shows, and puts it back when the site's rewrite takes it out
   * (`restoreWipedTranslation`); see UNSHOWN_NUMBER_ONLY_RETRY_MS for one that shows none,
   * or not all of one.
   * A price ticker, a clock or a counter changes its numbers for as long as the page is
   * open, each new number misses the cache, and the window above refills every 10 s:
   * without this, such a source costs a request every couple of seconds until the tab
   * closes.
   */
  private static readonly MAX_NUMBER_ONLY_PASSES = 3
  /**
   * Past MAX_NUMBER_ONLY_PASSES, a source that doesn't show a translation of all it says
   * is translated again this long after its last pass, on its next change or on a timer if
   * it stops changing (`scheduleUnshownRetry`). It shows none when its last pass was
   * overtaken by a newer number or failed, when a refusal hold took the translation down,
   * or when the site took it out and `restoreWipedTranslation` can't put it back. In
   * translationOnly it can show one that lacks words the site added, when the pass for them
   * was lost the same way and the swap from before is still there (`swapsCoverText`).
   */
  private static readonly UNSHOWN_NUMBER_ONLY_RETRY_MS = 60_000
  private static readonly RETRANSLATE_RETRY_DEBOUNCE_MS = 1_000
  private static readonly DEFAULT_INTERSECTION_OPTIONS: SimpleIntersectionOptions = {
    root: null,
    rootMargin: "600px",
    threshold: 0.1,
  }

  private isPageTranslating: boolean = false
  /** Non-null while a start() is between its guard and activation; see start(). */
  private pendingStart: symbol | null = null
  private intersectionObserver: IntersectionObserver | null = null
  /**
   * Gates box-less units on the boxes they render through (see observeUnit).
   * Created for the first such unit, so most pages never get one.
   */
  private boxlessUnitObserver: IntersectionObserver | null = null
  /** Box-less units still waiting for one of their boxes to intersect. */
  private pendingBoxlessUnits = new WeakSet<HTMLElement>()
  private mutationObservers: MutationObserver[] = []
  private observedMutationRoots = new WeakSet<Node>()
  private walkId: string | null = null
  private intersectionOptions: IntersectionObserverInit
  private walkBlockedElementsCache = new WeakSet<HTMLElement>()
  private ancestorsWithWalkBlockedElements = new WeakSet<HTMLElement>()
  private refreshingTranslatedSources = new WeakSet<HTMLElement>()
  private translatedSourceMutationVersions = new WeakMap<HTMLElement, number>()
  // Enumerable so an external CSS reveal can retry them; pruned by isConnected
  // on every pass, so a detached source is dropped at the next mutation batch.
  private blockedStaleSources = new Set<HTMLElement>()
  private retranslationBudgets = new WeakMap<HTMLElement, RetranslationBudget>()
  private retranslatedTexts = new WeakMap<HTMLElement, RetranslatedText>()
  /**
   * Sources left as they are at the number cap while no translation of them is registered,
   * as after a pass that a newer number overtook and that was dropped, or a refusal hold
   * that took the translation down: nothing marks them stale any more, so the mutation
   * handler looks for them itself (`findHeldSource`), and a change to their words still
   * translates them.
   */
  private unwatchedNumberCappedSources = new WeakSet<HTMLElement>()
  /**
   * Source text when `restoreWipedTranslation` last put a source's translation back, since
   * its last pass.
   */
  private restoredTexts = new WeakMap<HTMLElement, string>()
  /** Where the site took each bilingual wrapper out from; see `restoreWipedTranslation`. */
  private wipedWrapperPlacements = new WeakMap<HTMLElement, { parent: Node; before: Node | null }>()
  /**
   * Armed past the number cap while a source doesn't show its whole translation, so it is
   * translated again even if the site stops changing it; see UNSHOWN_NUMBER_ONLY_RETRY_MS.
   * Strong so stop() can clear them; an entry goes when its timer fires.
   */
  private unshownRetryTimers = new Map<HTMLElement, ReturnType<typeof setTimeout>>()
  /**
   * Built-in AI refused a paragraph of this session: the credit ran out or the account is
   * signed out. Every retranslation on that provider would be refused the same way, until
   * the reader comes back to the tab (`sendSourcesHeldByRefusal`) or the page is on another
   * provider (`pageProviderId`, `isRefusedOn`).
   */
  private builtInAiRefused = false
  /** Sources that changed while Built-in AI refused; see `holdForRefusal`. */
  private sourcesHeldByRefusal = new Set<HTMLElement>()
  /**
   * The page translation provider as this session last saw it, at its start and at each
   * changed source. Each request reads the provider anew, so the reader can pick another
   * partway down a page, in the popup for one. A refusal is taken for this provider's, and
   * a changed source that finds another one ends the hold. If the reader moved to a
   * Built-in AI model that refused before any source changed, the first one to change ends
   * the hold for nothing, is refused, and starts it again.
   */
  private pageProviderId: string | null = null
  private retranslateRetries = new WeakMap<HTMLElement, DebouncedRetry>()
  // Strong and enumerable so stop() can cancel in-flight retries; entries are
  // removed when a retry fires, so the set only holds armed timers.
  private pendingRetranslateRetries = new Set<DebouncedRetry>()
  private translationSessionVersion = 0
  /** Pending initial chunked walk; mutation handling serializes behind it. */
  private initialWalkDone: Promise<void> | null = null
  private titleObserver: MutationObserver | null = null
  // Non-null exactly while the tab title is being tracked.
  private lastSourceTitle: string | null = null
  private lastAppliedTranslatedTitle: string | null = null
  // Never reset: a request from before a stop or a switch-off must not match
  // a later one's version.
  private titleRequestVersion = 0
  // The "translate tab title" switch: read when a session starts, then kept
  // current by setTitleTranslationEnabled.
  private titleTranslationEnabled = true
  /** Stops this session listening for Built-in AI refusals; see `listenForRefusals`. */
  private stopListeningForRefusals: (() => void) | null = null

  constructor(
    intersectionOptions: SimpleIntersectionOptions = {},
    private readonly getDetectedPageLanguage: (
      url: string,
    ) => LanguageTag | "und" | undefined = () => undefined,
  ) {
    if (intersectionOptions.threshold !== undefined) {
      if (intersectionOptions.threshold < 0 || intersectionOptions.threshold > 1) {
        throw new Error("IntersectionObserver threshold must be between 0 and 1")
      }
    }

    this.intersectionOptions = {
      ...PageTranslationManager.DEFAULT_INTERSECTION_OPTIONS,
      ...intersectionOptions,
    }
  }

  get isActive(): boolean {
    return this.isPageTranslating
  }

  async start(analyticsContext?: FeatureUsageContext<"page_translation">): Promise<void> {
    if (this.isPageTranslating) {
      log.debug("Ignored a start: page translation is already on")
      return
    }
    if (this.pendingStart) {
      log.info("Ignored a start: another one is already pending")
      return
    }

    // Claim the start slot for the whole pre-activation span: its awaits
    // (config read, availability gate) would otherwise let a second trigger
    // pass the isPageTranslating guard above and run a duplicate initial
    // walk. stop() clears the slot to cancel a still-pending start.
    const startToken = Symbol("page-translation-start")
    this.pendingStart = startToken
    try {
      await this.runStart(startToken, analyticsContext)
    } finally {
      if (this.pendingStart === startToken) {
        this.pendingStart = null
      }
    }
  }

  private async runStart(
    startToken: symbol,
    analyticsContext?: FeatureUsageContext<"page_translation">,
  ): Promise<void> {
    const trackedContext = window === window.top ? analyticsContext : undefined

    const config = await getLocalConfig()
    if (this.pendingStart !== startToken) {
      return
    }
    if (!config) {
      log.error("Global config is not initialized")
      return
    }
    // Every way of starting comes through here: the shortcut, the popup, the floating button,
    // the context menu, auto-translation, a frame following the top frame. With page
    // translation switched off in simple mode, none of them translates.
    if (!isFeatureOn(config, "pageTranslation")) {
      log.debug("Ignored a start: page translation is switched off")
      return
    }
    this.titleTranslationEnabled = config.pageTranslation.page.translateTitle

    // The website's guide is read before anyone has logged in, while a fresh install
    // translates pages with Built-in AI, which needs an account. There, page translation
    // runs on the machine translator this network reaches instead, without touching the
    // config.
    const guideProviderId = isGuideStepUrl(window.location.href)
      ? await sendMessage("getFreeTranslateProviderId").catch(() => MICROSOFT_TRANSLATE_PROVIDER_ID)
      : null
    if (this.pendingStart !== startToken) {
      return
    }
    setPageTranslationProviderIdOverride(guideProviderId)

    const requestedProviderConfig = resolvePageTranslationProviderOrNull(config)
    const providerAnalytics = classifyResolvedProvider(requestedProviderConfig)
    const startedUrl = window.location.href
    const configuredSourceCode = config.language.sourceCode
    const pageAnalytics = () => {
      const sourceCode =
        configuredSourceCode === "auto"
          ? this.getDetectedPageLanguage(startedUrl)
          : configuredSourceCode
      return {
        translation_mode: config.pageTranslation.mode,
        target_language: config.language.targetCode,
        ...(sourceCode && sourceCode !== "und" ? { source_language: sourceCode } : {}),
      }
    }

    if (
      !validateTranslationConfigAndToast({
        providersConfig: config.providersConfig,
        pageTranslation: {
          ...config.pageTranslation,
          providerId: getPageTranslationProviderId(config),
        },
        language: config.language,
      })
    ) {
      if (trackedContext) {
        void trackFeatureUsed({
          ...trackedContext,
          ...providerAnalytics,
          ...pageAnalytics(),
          outcome: "failure",
          failure_reason: "precheck",
        })
      }
      return
    }

    // The config validator above already rejects an unresolved provider. Keep the
    // explicit guard for type-safety and for malformed storage snapshots.
    if (!requestedProviderConfig) return

    // Read before the check below makes the session's ref; see
    // setPageTranslationSessionProviderRef.
    const reasoningChoice =
      requestedProviderConfig.kind === "system"
        ? await readHostedAiReasoningChoice(requestedProviderConfig.model, "pageTranslation")
        : undefined
    const availability = await checkProviderAvailability(requestedProviderConfig, "pageTranslation")
    if (this.pendingStart !== startToken) {
      return
    }
    if (!availability.available) {
      if (trackedContext) {
        void trackFeatureUsed({
          ...trackedContext,
          ...providerAnalytics,
          ...pageAnalytics(),
          outcome: "failure",
          failure_reason: "precheck",
        })
      }

      // Someone Built-in AI refused is asked to log in (a guest) or to upgrade (a spent
      // pool; Ultra, which has no plan above it, to buy a credit pack), or to switch to
      // machine translation and go on; see getPagePromptOptions. Frames leave that to the
      // top frame: one page, one prompt. Anything else, and Ultra when it may not buy a
      // pack, keeps to a toast.
      if (window !== window.top) {
        if (!isUserStarted(analyticsContext) || !getBuiltInAiRefusalKind(availability.error)) {
          toastManager.add({ type: "error", title: availability.message })
        }
        return
      }
      const prompted = await promptForBuiltInAiRefusal(availability.error, {
        ...getPagePromptOptions(analyticsContext),
        retry: () => void this.start(analyticsContext),
        isCurrent: () => this.pendingStart === startToken,
      })
      if (!prompted) {
        toastManager.add({ type: "error", title: availability.message })
      }
      return
    }

    try {
      const providerConfig = resolvePageTranslationProvider(config)

      // Activate before the notify round trip: once the flag is set, stop()
      // is authoritative for teardown, so a cancel arriving during any await
      // below tears the session down instead of racing a pending start. The
      // session-version checks after each await abort the rest of the setup
      // once such a teardown (or a newer session) has happened.
      this.isPageTranslating = true
      this.translationSessionVersion += 1
      const sessionVersion = this.translationSessionVersion

      beginPageTranslationSession()
      setPageTranslationSessionProviderRef(availability.providerRef, reasoningChoice)
      this.pageProviderId = getPageTranslationProviderId(config)
      this.listenForRefusals(sessionVersion, analyticsContext)

      try {
        await sendMessage("setAndNotifyPageTranslationStateChangedByManager", {
          enabled: true,
          url: window.location.href,
        })
      } catch (error) {
        // Roll back the not-yet-visible activation locally (the notify
        // channel just failed, so there is no background state to correct);
        // without this the manager would stay "active" with no observers.
        if (this.translationSessionVersion === sessionVersion) {
          this.stopInternal({ notify: false })
        }
        throw error
      }
      if (this.translationSessionVersion !== sessionVersion) {
        return
      }

      const siteRule = getDocumentSiteRule(config)
      if (siteRule.injectedCss) {
        void ensureSiteRuleCSS(document, siteRule.injectedCss)
      }

      // Same predicate `getWebPagePromptContext` uses to decide whether it
      // needs the context at all. Excluding system providers was right while
      // hosted runs sent no context; now that they do, skipping the warm-up
      // only moves the Defuddle full-document parse out of setup and into the
      // first translation call, where it blocks the first visible paragraph
      // and janks the main thread on a long page.
      await this.primeDocumentTitleContext(
        config.pageTranslation.enableAIContentAware &&
          canResolvedProviderRefGenerateText(providerConfig),
      )
      if (this.translationSessionVersion !== sessionVersion) {
        return
      }
      // The live value, not the config read above: the switch may have been
      // flipped while this start was awaiting.
      if (this.titleTranslationEnabled) {
        this.startDocumentTitleTracking()
      }

      // Listen to existing elements when they enter the viewport
      const walkId = getRandomUUID()
      this.walkId = walkId
      this.intersectionObserver = new IntersectionObserver((entries, observer) => {
        const targets: HTMLElement[] = []
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          observer.unobserve(entry.target)
          if (isHTMLElement(entry.target) && !entry.target.closest(`.${CONTENT_WRAPPER_CLASS}`)) {
            targets.push(entry.target)
          }
        }
        this.translateIntersectedUnits(targets, walkId)
      }, this.intersectionOptions)

      // Observe mutations BEFORE the chunked walk: page JS runs between walk
      // slices, and records emitted meanwhile must not be lost. The walk only
      // writes data-read-frog-* attributes, which this observer's
      // attributeFilter never reports, so this creates no feedback loop.
      //
      // Root the observer at documentElement, NOT body: routers like Turbo
      // Drive replace the body NODE itself on every visit, and an observer
      // bound to the old body goes permanently blind — the soft URL-change
      // path (refreshSiteRuleCSS) intentionally never re-attaches observers.
      // On documentElement the swap itself surfaces as a childList record
      // with addedNodes=[newBody], which walks the new body like any other
      // inserted subtree.
      this.observeMutations(document.documentElement)

      // Label existing elements in time-sliced chunks (walkability caching is
      // handled by the walk's onBlockedElement callback). Start at
      // documentElement so pre-existing reader roots mounted beside body are
      // included as well as ordinary body content.
      const initialWalk = this.observeTopLevelParagraphs(document.documentElement, config, {
        chunked: true,
      })
      this.initialWalkDone = initialWalk
      try {
        await initialWalk
      } finally {
        // A newer start() may already have installed a newer walk's promise.
        if (this.initialWalkDone === initialWalk) {
          this.initialWalkDone = null
        }
      }

      if (trackedContext) {
        void trackFeatureUsed({
          ...trackedContext,
          ...providerAnalytics,
          ...pageAnalytics(),
          outcome: "success",
        })
      }
    } catch (error) {
      if (trackedContext) {
        void trackFeatureUsed({
          ...trackedContext,
          ...providerAnalytics,
          ...pageAnalytics(),
          outcome: "failure",
          failure_reason: classifyFailureReason(error),
        })
      }
      throw error
    }
  }

  stop(options?: { userInitiated?: boolean }): void {
    this.stopInternal({ notify: true, userInitiated: options?.userInitiated })
  }

  /**
   * Once Built-in AI refuses a paragraph partway down a page, translated paragraphs that
   * change are held (`holdForRefusal`) rather than sent: on a page whose text keeps
   * changing, every retranslation would be refused again, several times a second until the
   * tab closed. New paragraphs still ask, so they translate again once the credit is back,
   * and the held ones go when the reader comes back to the tab or has picked another
   * provider (`pageProviderId`).
   *
   * The top frame also asks to upgrade, once a session, when the pool runs dry; see
   * getPagePromptOptions for how an automatic session asks. Each paragraph after that
   * shows its own inline error, but a page of them doesn't say what to do. The session
   * answers for every spent-pool failure in its frame, hover translation's included, so
   * nothing else asks again. Switching to machine translation from that prompt starts the
   * page over, so the paragraphs that showed an error are translated too. Ultra is asked
   * to buy a credit pack instead, and keeps to the inline errors when it may not.
   */
  private listenForRefusals(
    sessionVersion: number,
    analyticsContext: FeatureUsageContext<"page_translation"> | undefined,
  ): void {
    let asked = false
    const stopListeningForFailures = onPageTranslationRequestFailed((error) => {
      const refusal = getBuiltInAiRefusalKind(error)
      if (refusal === null) {
        return
      }
      this.builtInAiRefused = true
      if (refusal !== "upgrade" || window !== window.top) {
        return
      }
      claimPageTranslationRequestFailure(error)
      if (asked) {
        return
      }
      asked = true
      void promptForBuiltInAiRefusal(error, {
        ...getPagePromptOptions(analyticsContext),
        kinds: ["upgrade"],
        retry: () => {
          this.stop()
          void this.start(analyticsContext)
        },
        isCurrent: () => this.translationSessionVersion === sessionVersion,
      })
    })
    const sendOnReturn = () => {
      if (document.visibilityState === "visible") {
        void this.sendSourcesHeldByRefusal(sessionVersion)
      }
    }
    document.addEventListener("visibilitychange", sendOnReturn)
    this.stopListeningForRefusals = () => {
      stopListeningForFailures()
      document.removeEventListener("visibilitychange", sendOnReturn)
    }
  }

  /**
   * Log in and Upgrade both open the website in another tab, and nothing tells this one
   * when the reader is done there: coming back is the cue to send what the refusal held, as
   * subtitles do.
   */
  private async sendSourcesHeldByRefusal(sessionVersion: number): Promise<void> {
    if (!this.builtInAiRefused) return
    const config = await getLocalConfig()
    if (
      !config ||
      !this.builtInAiRefused ||
      !this.isPageTranslating ||
      this.translationSessionVersion !== sessionVersion
    ) {
      return
    }
    await this.endRefusalHold(config, sessionVersion)
  }

  /**
   * Every held source is tried at once; still refused, each shows the inline error, and the
   * first refusal holds later changes again. One past the number cap keeps to the cap: its
   * translation goes back if it can, with no request when the source then shows all it
   * says translated, and otherwise it is sent when its retry is due
   * (UNSHOWN_NUMBER_ONLY_RETRY_MS), which is at once if that time has passed.
   */
  private async endRefusalHold(config: Config, sessionVersion: number): Promise<void> {
    this.builtInAiRefused = false
    const held = [...this.sourcesHeldByRefusal]
    this.sourcesHeldByRefusal.clear()
    await Promise.all(
      held.map((source) => this.retranslateChangedSource(source, config, sessionVersion)),
    )
  }

  /**
   * Whether the refusal holds retranslation on `providerId`. Nothing on a refusal says
   * which provider made it, and one can come after the reader has moved to another: from a
   * request that was already under way, or passed to the other provider's waiting requests
   * when the queue fails its backlog (`failCurrentBacklog`). Only Built-in AI refuses this
   * way, so on any other provider it holds nothing.
   */
  private isRefusedOn(providerId: string): boolean {
    return this.builtInAiRefused && isBuiltInAiProviderId(providerId)
  }

  /**
   * Keeps a source that changed while Built-in AI refuses, to send when the hold ends
   * (`endRefusalHold`), and takes its translation down meanwhile: a list or a table that
   * reuses its rows would otherwise show one row's translation under another's text. Any
   * change does it, a live number included: one rule, at the cost of the translation a
   * ticker could have kept. In translationOnly, the swapped nodes that still hold our text
   * go back to their originals, as before a retranslation's request.
   */
  private holdForRefusal(source: HTMLElement): void {
    for (const held of this.sourcesHeldByRefusal) {
      if (!held.isConnected) this.sourcesHeldByRefusal.delete(held)
    }
    this.sourcesHeldByRefusal.add(source)
    const wrapper = getBilingualTranslationStateForSource(source)?.wrapper
    if (wrapper) removeTranslatedWrapperWithRestore(wrapper)
    const group = getVirtualParagraphGroupForSource(source)
    if (group) disposeVirtualParagraphGroup(group)
    if (getTranslationOnlyAnchorState(source)) {
      restoreTranslationOnlySwapsForAnchor(source, undefined, { keepRecords: true })
    }
  }

  setTitleTranslationEnabled(enabled: boolean): void {
    this.titleTranslationEnabled = enabled
    if (!this.isPageTranslating) {
      return
    }
    if (enabled) {
      this.startDocumentTitleTracking()
    } else {
      this.stopDocumentTitleTracking()
    }
  }

  async refreshSiteRuleCSS(): Promise<void> {
    // Never tear down wrappers / observers on a route change. A full
    // stop→start flash is what users see as "translations disappear then
    // reappear" on SPA clicks — and both Navigation API events fire
    // synchronously inside pushState, BEFORE the router swaps the DOM, so a
    // teardown here always hits the still-visible previous page. New route
    // content is walked via the existing MutationObserver instead.
    if (!this.isPageTranslating) return
    const config = await getLocalConfig()
    if (!config || !this.isPageTranslating) return

    const siteRule = getDocumentSiteRule(config)
    if (siteRule.injectedCss) {
      // ensureSiteRuleCSS replaces the existing sheet's contents in place —
      // no remove-first, which would leave a gap with no site CSS applied
      // and flash layout on rules that exist to pin it (e.g. cnbc.com).
      void ensureSiteRuleCSS(document, siteRule.injectedCss)
    } else {
      removeSiteRuleCSS(document)
    }
  }

  private stopInternal({
    notify,
    userInitiated,
  }: {
    notify: boolean
    userInitiated?: boolean
  }): void {
    // Cancel a start() still awaiting its pre-activation gates: the manager
    // is not active yet, so the guard below would no-op this stop and the
    // pending start would activate translation after the user cancelled.
    this.pendingStart = null

    if (!this.isPageTranslating) {
      log.debug("Ignored a stop: page translation is already off")
      return
    }

    if (notify) {
      void sendMessage("setAndNotifyPageTranslationStateChangedByManager", {
        enabled: false,
        url: window.location.href,
        userInitiated,
      })
    }

    // Drain this session's queued/in-flight requests in the background —
    // without this, a long page keeps burning network/CPU/quota for minutes
    // after the user cancels (#1881). Fire-and-forget: the synchronous DOM
    // cleanup below finishes long before any rejection lands.
    this.stopListeningForRefusals?.()
    this.stopListeningForRefusals = null
    const endedSessionId = endPageTranslationSession()
    if (endedSessionId) {
      void sendMessage("cancelPageTranslationRequests", { sessionId: endedSessionId }).catch(
        (error) => log.warn("Failed to cancel pending translation requests", { error }),
      )
    }
    endParagraphDiagnosisSession()

    this.isPageTranslating = false
    this.translationSessionVersion += 1
    this.walkId = null
    this.walkBlockedElementsCache = new WeakSet()
    this.ancestorsWithWalkBlockedElements = new WeakSet()
    this.refreshingTranslatedSources = new WeakSet()
    this.translatedSourceMutationVersions = new WeakMap()
    this.blockedStaleSources.clear()
    this.pendingRetranslateRetries.forEach((retry) => retry.clear())
    this.pendingRetranslateRetries.clear()
    this.retranslateRetries = new WeakMap()
    this.retranslationBudgets = new WeakMap()
    this.retranslatedTexts = new WeakMap()
    this.unwatchedNumberCappedSources = new WeakSet()
    this.wipedWrapperPlacements = new WeakMap()
    this.restoredTexts = new WeakMap()
    this.unshownRetryTimers.forEach((timer) => clearTimeout(timer))
    this.unshownRetryTimers.clear()
    this.builtInAiRefused = false
    this.sourcesHeldByRefusal.clear()
    this.stopDocumentTitleTracking()

    if (this.intersectionObserver) {
      this.intersectionObserver.disconnect()
      this.intersectionObserver = null
    }
    if (this.boxlessUnitObserver) {
      this.boxlessUnitObserver.disconnect()
      this.boxlessUnitObserver = null
    }
    this.pendingBoxlessUnits = new WeakSet()
    this.mutationObservers.forEach((observer) => observer.disconnect())
    this.mutationObservers = []
    this.observedMutationRoots = new WeakSet()

    removeSiteRuleCSS(document)
    removeAllTranslatedWrapperNodes()
    cleanupNodeSiteRuleCSSIfUnused(document)
  }

  registerPageTranslationTriggers(): () => void {
    let startTime = 0
    let startTouches: TouchList | null = null

    const reset = () => {
      startTime = 0
      startTouches = null
    }

    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 4) {
        startTime = performance.now()
        startTouches = e.touches
      } else {
        reset()
      }
    }

    const onMove = (e: TouchEvent) => {
      if (!startTouches) return
      if (e.touches.length !== 4) {
        reset()
        return
      }

      for (let i = 0; i < 4; i++) {
        const dx = e.touches[i]!.clientX - startTouches[i]!.clientX
        const dy = e.touches[i]!.clientY - startTouches[i]!.clientY
        if (dx * dx + dy * dy > PageTranslationManager.MOVE_THRESHOLD) {
          reset()
          return
        }
      }
    }

    const onEnd = () => {
      if (!startTouches) return
      if (performance.now() - startTime < PageTranslationManager.MAX_DURATION) {
        if (this.isPageTranslating) {
          this.stop({ userInitiated: true })
        } else {
          void this.start(
            createFeatureUsageContext(
              ANALYTICS_FEATURE.PAGE_TRANSLATION,
              ANALYTICS_SURFACE.TOUCH_GESTURE,
            ),
          )
        }
      }
      reset()
    }

    document.addEventListener("touchstart", onStart, { passive: true })
    document.addEventListener("touchmove", onMove, { passive: true })
    document.addEventListener("touchend", onEnd, { passive: true })
    document.addEventListener("touchcancel", reset, { passive: true })

    // Teardown: remove all touch listeners
    return () => {
      document.removeEventListener("touchstart", onStart)
      document.removeEventListener("touchmove", onMove)
      document.removeEventListener("touchend", onEnd)
      document.removeEventListener("touchcancel", reset)
    }
  }

  private shouldManageDocumentTitle(): boolean {
    return window === window.top
  }

  private async primeDocumentTitleContext(shouldPrimeWebPageContext: boolean): Promise<void> {
    if (!this.shouldManageDocumentTitle() || !shouldPrimeWebPageContext) {
      return
    }

    try {
      await getOrCreateWebPageContext()
    } catch (error) {
      log.warn("Failed to prime webpage context before translating document title", { error })
    }
  }

  private startDocumentTitleTracking(): void {
    if (!this.shouldManageDocumentTitle() || this.lastSourceTitle !== null) {
      return
    }

    this.lastSourceTitle = document.title || ""
    this.lastAppliedTranslatedTitle = null

    this.observeDocumentTitle()
    void this.syncDocumentTitle(this.lastSourceTitle)
  }

  private stopDocumentTitleTracking(): void {
    if (!this.shouldManageDocumentTitle() || this.lastSourceTitle === null) {
      return
    }

    const currentTitle = document.title || ""
    if (currentTitle !== this.lastAppliedTranslatedTitle) {
      this.lastSourceTitle = currentTitle
    }

    if (this.titleObserver) {
      this.titleObserver.disconnect()
      this.titleObserver = null
    }

    this.titleRequestVersion++

    if (this.lastSourceTitle !== null && document.title !== this.lastSourceTitle) {
      document.title = this.lastSourceTitle
    }
    clearAppliedDocumentTitleTranslation()

    this.lastSourceTitle = null
    this.lastAppliedTranslatedTitle = null
  }

  private observeDocumentTitle(): void {
    if (!document.head) {
      return
    }

    if (this.titleObserver) {
      this.titleObserver.disconnect()
    }

    this.titleObserver = new MutationObserver(() => {
      this.handleDocumentTitleMutation()
    })

    this.titleObserver.observe(document.head, {
      childList: true,
      subtree: true,
      characterData: true,
    })
  }

  private handleDocumentTitleMutation(): void {
    if (!this.isPageTranslating || !this.shouldManageDocumentTitle()) {
      return
    }

    const currentTitle = document.title || ""

    if (currentTitle === this.lastSourceTitle) {
      return
    }

    if (currentTitle === this.lastAppliedTranslatedTitle) {
      return
    }

    this.lastSourceTitle = currentTitle
    void this.syncDocumentTitle(currentTitle)
  }

  private async syncDocumentTitle(sourceTitle: string): Promise<void> {
    if (!sourceTitle.trim() || !this.isPageTranslating || !this.shouldManageDocumentTitle()) {
      return
    }

    const requestVersion = ++this.titleRequestVersion

    try {
      const translatedTitle = await translateTextForPageTitle(sourceTitle)
      if (!this.isPageTranslating || requestVersion !== this.titleRequestVersion) {
        return
      }

      const nextTitle = translatedTitle || sourceTitle
      this.lastAppliedTranslatedTitle = nextTitle
      // Before the write, so no prompt can see the translation without it.
      setAppliedDocumentTitleTranslation(sourceTitle, nextTitle)

      if (document.title === nextTitle) {
        return
      }

      document.title = nextTitle
    } catch (error) {
      // A cancelled session's title request rejecting is expected, not noise.
      if (isTranslationCancelledError(error)) return
      if (requestVersion === this.titleRequestVersion) {
        log.warn("Failed to translate document title", { error })
      }
    }
  }

  private async observeTopLevelParagraphs(
    container: HTMLElement,
    existingConfig?: Config,
    options: { chunked?: boolean } = {},
  ): Promise<void> {
    const observer = this.intersectionObserver
    // Capture locals: this method awaits, and `this.walkId` may belong to a
    // newer session by the time an await resumes.
    const walkId = this.walkId
    if (!walkId || !observer) return

    const config = existingConfig ?? (await getLocalConfig())
    if (!config) {
      log.error("Global config is not initialized")
      return
    }
    if (this.walkId !== walkId) return

    // Skip if container has an ancestor that should not be walked into
    if (hasNoWalkAncestor(container, config)) return

    const onBlockedElement = (element: HTMLElement) => {
      this.cacheWalkBlockedElement(element)
    }
    if (options.chunked) {
      const result = await walkAndLabelElementChunked(container, walkId, config, {
        onBlockedElement,
        shouldContinue: () => this.isPageTranslating && this.walkId === walkId,
      })
      if (result === null || this.walkId !== walkId) return
    } else {
      walkAndLabelElement(container, walkId, config, { onBlockedElement })
    }

    // if container itself has paragraph and the id
    if (
      container.hasAttribute("data-read-frog-paragraph") &&
      container.getAttribute("data-read-frog-walked") === walkId
    ) {
      this.observeParagraphUnit(container, walkId, config, 0)
      return
    }

    const paragraphs = this.collectParagraphElementsDeep(container, walkId)
    const topLevelParagraphs = paragraphs.filter((el) => {
      const ancestor = el.parentElement?.closest("[data-read-frog-paragraph]")
      // keep it if either:
      //  • no paragraph ancestor at all, or
      //  • the ancestor is *not* inside container
      return !ancestor || !containsAcrossShadow(container, ancestor)
    })
    topLevelParagraphs.forEach((el) => this.observeParagraphUnit(el, walkId, config, 0))
  }

  /**
   * Observe a paragraph as one lazy-translation unit — unless it is so tall
   * that its first intersection would expand into (nearly) the whole page at
   * once. docs.docker.com labels its entire flat 185k-px <article> as ONE
   * paragraph (inline <em> dates are direct children), which defeated
   * viewport gating and enqueued 5k+ paragraphs instantly (#1881). Giant
   * paragraphs are split: their next-level descendant paragraphs are observed
   * individually instead.
   *
   * The split is only sound when the giant owns no prose of its own: by the
   * labeling rule every other character inside it already sits in one of the
   * chosen units. That holds on docs.docker.com (its <article>'s own direct
   * text is zero chars) but inverts on <br>-delimited article bodies, where
   * the bare text IS the article and the inline <i>/<span> fragments are the
   * strays — splitting there stranded 92% of a Blogger post and 98.9% of
   * paulgraham.com/greatwork.html, and gave the stray <i> its own
   * mid-sentence translation. See canSplitGiantWithoutStrandingOwnText.
   *
   * Exception: a newline-preserving flow container is never split into
   * inline descendants — see canSplitParagraphIntoDescendants.
   */
  private observeParagraphUnit(
    element: HTMLElement,
    walkId: string,
    config: Config,
    depth: number,
  ): void {
    const observer = this.intersectionObserver
    if (!observer) return

    if (depth >= GIANT_PARAGRAPH_MAX_SPLIT_DEPTH || renderedHeight(element) <= maxUnitHeight()) {
      this.observeUnit(observer, element, walkId)
      return
    }

    const innerTopLevelParagraphs = this.collectParagraphElementsDeep(element, walkId).filter(
      (paragraph) => {
        if (paragraph === element) return false
        const ancestor = paragraph.parentElement?.closest("[data-read-frog-paragraph]")
        // Keep only paragraphs whose nearest paragraph ancestor is the giant
        // itself (or that have none inside it, e.g. across shadow roots).
        return !ancestor || ancestor === element || !containsAcrossShadow(element, ancestor)
      },
    )
    if (innerTopLevelParagraphs.length === 0) {
      // Unsplittable giant (no nested paragraphs) — observe it whole.
      this.observeUnit(observer, element, walkId)
      return
    }
    if (
      // Bounded by the very thing #1881 measures as harm: how many units one
      // intersection enqueues. Above the cap, keeping viewport gating beats
      // rescuing the giant's own text.
      innerTopLevelParagraphs.length <= GIANT_SPLIT_STRANDED_TEXT_MAX_UNITS &&
      // <body> is force-block and picks up a paragraph label from any stray
      // direct text node, so refusing there would collapse the whole document
      // into ONE observed unit — the outcome the traversal's document-root
      // guard exists to prevent (gating dies, and the translated-region
      // querySelector becomes a document-wide silent skip).
      element !== element.ownerDocument.body &&
      !canSplitGiantWithoutStrandingOwnText(element, config, walkId)
    ) {
      this.observeUnit(observer, element, walkId)
      return
    }
    if (!canSplitParagraphIntoDescendants(element, innerTopLevelParagraphs, config, walkId)) {
      // A newline-preserving flow (X note tweet: pre-wrap div of inline
      // rich-text <span> paragraphs,
      // https://x.com/davidjpark96/status/1789773192435060737) must not be
      // split when the container-level virtual-paragraph plan can segment it
      // instead — per-span observation translates each span as one blob,
      // destroying the blank-line paragraph structure.
      // Both modes now have such a plan, but they need different things from
      // it, which is why the decision lives in canSplitParagraphIntoDescendants
      // rather than here: bilingual can interleave a wrapper at any boundary,
      // while translationOnly has to cut the units apart into whole nodes and
      // therefore keeps per-span observation for the plans it cannot express.
      this.observeUnit(observer, element, walkId)
      return
    }
    for (const paragraph of innerTopLevelParagraphs) {
      this.observeParagraphUnit(paragraph, walkId, config, depth + 1)
    }
  }

  /**
   * Hand one paragraph unit to the viewport gate.
   *
   * A unit with a box is observed directly, as before. A box-less unit
   * (`display: contents`; Telegram web wraps every message in one) can never
   * intersect, so it would never translate. It is gated on boxes instead:
   * preferably the box its content is laid out in, which covers all of it,
   * plain text included; when what that box lays out is larger than a
   * split-sized unit (a long column, a scrolling list or row), the unit's own
   * inner boxes. A unit with neither keeps the direct observation.
   *
   * A unit inside a closed menu is box-less too, but it is observed directly
   * like a rendered one: it intersects once the site shows it. Gating it on a
   * visible ancestor would translate every closed menu on the page up front,
   * ahead of the content on screen.
   */
  private observeUnit(observer: IntersectionObserver, unit: HTMLElement, walkId: string): void {
    if (hasBox(unit) || isInHiddenRegion(unit)) {
      // It may have been box-less when first registered; its old gate must not
      // translate it a second time.
      this.pendingBoxlessUnits.delete(unit)
      observer.observe(unit)
      return
    }
    const layoutBox = findLayoutBox(unit)
    const boxes =
      layoutBox && layoutFitsSplitCap(layoutBox) ? [layoutBox] : collectRenderedBoxes(unit)
    if (boxes.length === 0) {
      observer.observe(unit)
      return
    }
    this.pendingBoxlessUnits.add(unit)
    const boxlessUnitObserver = this.getBoxlessUnitObserver(walkId)
    for (const box of boxes) boxlessUnitObserver.observe(box)
  }

  /** Run a pending unit's registration again against the page as it is now. */
  private registerUnitAgain(unit: HTMLElement): void {
    if (this.intersectionObserver && this.walkId) {
      this.observeUnit(this.intersectionObserver, unit, this.walkId)
    }
  }

  private getBoxlessUnitObserver(walkId: string): IntersectionObserver {
    this.boxlessUnitObserver ??= new IntersectionObserver((entries, observer) => {
      const units: HTMLElement[] = []
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        observer.unobserve(entry.target)
        units.push(...this.takePendingUnitsAt(entry.target))
      }
      this.translateIntersectedUnits(units, walkId)
    }, this.intersectionOptions)
    return this.boxlessUnitObserver
  }

  /**
   * The pending box-less units an intersecting box speaks for: those it renders
   * part of (its ancestors) and those laid out inside it (its descendants; a
   * layout box is only watched when what it lays out fits a split-sized unit).
   * Both are read from the live DOM, through shadow roots, rather than from a
   * box→unit map recorded at observe time, so the answer stays right after the
   * site moves nodes or the walk re-registers one as a unit of its own.
   * delete() lets each unit go once.
   */
  private takePendingUnitsAt(box: Element): HTMLElement[] {
    const units: HTMLElement[] = []
    const take = (element: Element) => {
      if (
        isHTMLElement(element) &&
        this.pendingBoxlessUnits.delete(element) &&
        !element.closest(`.${CONTENT_WRAPPER_CLASS}`)
      ) {
        units.push(element)
      }
    }
    for (
      let element = parentElementAcrossShadow(box);
      element;
      element = parentElementAcrossShadow(element)
    ) {
      take(element)
    }
    // Every match, nested ones included: the box is unobserved after this, so a
    // pending unit left inside another one would have nothing left to fire it.
    // Taking them together is only safe while all of it fits a split-sized
    // unit; a box that grew past that since it was chosen (history loaded in
    // while it was off-screen) gives each unit a gate of its own instead.
    if (isHTMLElement(box)) {
      const inside = deepQueryAllSelector(box, (element) => this.pendingBoxlessUnits.has(element))
      if (layoutFitsSplitCap(box)) inside.forEach(take)
      else inside.forEach((unit) => this.registerUnitAgain(unit))
    }
    return units
  }

  /**
   * Removed subtrees are unobserved whether or not they held a pending unit, so
   * virtualized or re-rendered content does not stay observed after it is gone.
   */
  private unobserveRemovedGates(record: MutationRecord): void {
    const observer = this.boxlessUnitObserver
    if (!observer) return
    for (const node of record.removedNodes) {
      if (!isHTMLElement(node)) continue
      for (const removed of deepQueryAllSelector(node, () => true)) observer.unobserve(removed)
    }
  }

  private translateIntersectedUnits(units: HTMLElement[], walkId: string): void {
    if (units.length === 0) return
    void (async () => {
      // One config read per callback batch — a dense first intersection
      // can deliver hundreds of entries at once (#1881).
      const currentConfig = await getLocalConfig()
      if (!currentConfig) {
        log.error("Global config is not initialized")
        return
      }
      if (this.walkId !== walkId) return
      // One shared pacer bounds the batch's synchronous expansion work;
      // the liveness check stops paced expansion promptly if the user
      // cancels mid-flight (#1881).
      const pacer = createWorkPacer()
      const isWalkCurrent = () => this.walkId === walkId
      for (const unit of units) {
        if (isCoveredByEnclosingSwap(unit)) continue
        void translateWalkedElement(unit, walkId, currentConfig, false, pacer, isWalkCurrent)
      }
    })()
  }

  /**
   * Recursively collect elements with paragraph attributes from shadow roots and iframes
   */
  private collectParagraphElementsDeep(container: HTMLElement, walkId: string): HTMLElement[] {
    const result: HTMLElement[] = []

    const collectFromContainer = (root: HTMLElement | Document | ShadowRoot) => {
      const elements = root.querySelectorAll<HTMLElement>(
        `[data-read-frog-paragraph][data-read-frog-walked="${CSS.escape(walkId)}"]`,
      )
      result.push(...[...elements])
    }

    const traverseElement = (element: HTMLElement) => {
      if (element.shadowRoot) {
        collectFromContainer(element.shadowRoot)
        for (const child of element.shadowRoot.children) {
          if (child instanceof HTMLElement) {
            traverseElement(child)
          }
        }
      }

      for (const child of element.children) {
        if (child instanceof HTMLElement) {
          traverseElement(child)
        }
      }
    }

    collectFromContainer(container)
    traverseElement(container)

    return result
  }

  /**
   * Track the same blocked states that the traversal skips, so hidden accordion
   * panels can be re-walked when the site reveals an existing subtree.
   */
  private isWalkBlockedElement(element: HTMLElement, config: Config): boolean {
    return isWalkBlockedElementFilter(element, config)
  }

  private cacheWalkBlockedElement(element: HTMLElement): void {
    this.walkBlockedElementsCache.add(element)
    let current: HTMLElement | null = element
    while (current) {
      const root = current.getRootNode()
      current =
        current.parentElement ?? (root instanceof ShadowRoot ? (root.host as HTMLElement) : null)
      if (current) this.ancestorsWithWalkBlockedElements.add(current)
    }
  }

  private collectNewlyWalkableSubtrees(element: HTMLElement, config: Config): HTMLElement[] {
    if (this.didChangeToWalkable(element, config)) return [element]
    if (
      this.walkBlockedElementsCache.has(element) ||
      !this.ancestorsWithWalkBlockedElements.has(element)
    )
      return []

    // Ancestor selectors can reveal a cached descendant without changing the
    // ancestor's own walkability. Only follow branches leading to cached
    // blockers; ordinary class/style churn must not scan the entire subtree.
    // Weak membership avoids retaining detached nodes through their ancestors.
    const result: HTMLElement[] = []
    const children = [...element.children, ...(element.shadowRoot?.children ?? [])]
    for (const child of children) {
      if (
        isHTMLElement(child) &&
        (this.walkBlockedElementsCache.has(child) ||
          this.ancestorsWithWalkBlockedElements.has(child))
      ) {
        result.push(...this.collectNewlyWalkableSubtrees(child, config))
      }
    }
    return result
  }

  /**
   * Handle attribute changes and only trigger observation
   * when element transitions from blocked to walkable.
   */
  private didChangeToWalkable(element: HTMLElement, config: Config): boolean {
    const wasWalkBlocked = this.walkBlockedElementsCache.has(element)
    const isWalkBlockedNow = this.isWalkBlockedElement(element, config)

    // Update cache with current state
    if (isWalkBlockedNow) {
      this.cacheWalkBlockedElement(element)
    } else {
      this.walkBlockedElementsCache.delete(element)
    }

    return wasWalkBlocked && !isWalkBlockedNow
  }

  /**
   * Initialize walkability state for an element and its descendants
   */
  private addWalkBlockedElements(element: HTMLElement, config: Config): void {
    const walkBlockedElements = deepQueryTopLevelSelector(element, (el) =>
      this.isWalkBlockedElement(el, config),
    )
    walkBlockedElements.forEach((el) => this.cacheWalkBlockedElement(el))
  }

  /**
   * Start observing mutations for a container and all its shadow roots.
   *
   * A shadow tree is observed from its ShadowRoot, not from its top-level
   * children: components swap those children when they finish loading
   * (Bilibili's comment list replaces its spinner, #2663), and an observer on
   * the old children never sees the new ones. Its records are still handled
   * per top-level child, so the shadow gate can check that child.
   */
  private observeMutations(container: HTMLElement | ShadowRoot, config?: Config): void {
    // Dynamic pages re-add the same subtrees repeatedly; without dedup every
    // re-added shadow host gained a duplicate subtree observer (#1831).
    if (!this.observedMutationRoots.has(container)) {
      this.observedMutationRoots.add(container)
      const mutationObserver = new MutationObserver((records) => {
        if (!(container instanceof ShadowRoot)) {
          void this.handleMutationRecords(records, container)
          return
        }
        for (const [topLevelChild, childRecords] of groupByTopLevelChild(container, records)) {
          void this.handleMutationRecords(childRecords, topLevelChild ?? container)
        }
      })

      mutationObserver.observe(container, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["style", "class", "hidden", "aria-hidden"],
      })

      this.mutationObservers.push(mutationObserver)
    }
    if (container instanceof ShadowRoot) {
      for (const child of container.children) {
        if (isHTMLElement(child)) this.observeIsolatedDescendantsMutations(child, config)
      }
    } else {
      this.observeIsolatedDescendantsMutations(container, config)
    }
  }

  private static readonly SELF_NODE_CLASSES = [
    CONTENT_WRAPPER_CLASS,
    REACT_SHADOW_HOST_CLASS,
    SPINNER_CLASS,
  ]

  private isExtensionUtilityNode(node: Node): boolean {
    return (
      isHTMLElement(node) &&
      PageTranslationManager.SELF_NODE_CLASSES.some((cls) => node.classList.contains(cls))
    )
  }

  /**
   * Mutations the extension itself causes (wrapper/spinner/error-UI churn) must
   * not re-enter the staleness/traversal pipeline, or every translation becomes
   * fuel for the next retranslation (#1831). Site-driven removals of our
   * wrappers stay classified as host mutations so they retranslate once, or,
   * past the number cap, go back in (`restoreWipedTranslation`).
   */
  private isSelfInflictedRecord(record: MutationRecord): boolean {
    // Wrapper classes are set before insertion and data-read-frog-* labels are
    // not observed. Of our styles, a translation-only wrapper's `display` and
    // `content-visibility` and a block translation's `line-height` are set after
    // it. Such a record is taken for the site's, which finds nothing stale and
    // nothing new to translate.
    if (record.type === "attributes") return false
    // In-place swaps/restores write the site's own text nodes (no wrapper
    // ancestor); classify by the exact value the extension last wrote.
    if (record.type === "characterData" && wasCharacterDataChangeExtensionDriven(record.target)) {
      return true
    }
    // The LaTeXML reflow swaps an SVG box for a card during the walk that
    // already labels the card's content; walking it again would translate the
    // box twice.
    if (isLatexmlTextBoxReflowRecord(record)) return true
    const targetElement = isHTMLElement(record.target) ? record.target : record.target.parentElement
    const wrapperElement = targetElement?.closest<HTMLElement>(`.${CONTENT_WRAPPER_CLASS}`)
    if (wrapperElement) {
      // In-wrapper churn is normally our own (#1831) — but a divergence from
      // the post-insertion snapshot means the SITE rewrote our wrapper content
      // (truncation scripts like CNBC's, #1918). Those records must reach the
      // staleness walk so the budgeted retranslation repairs the wrapper. The
      // null snapshot covers the construction window and error-UI wrappers,
      // keeping their churn classified self-inflicted exactly as before.
      const state = getBilingualTranslationStateForWrapper(wrapperElement)
      return !(
        state &&
        state.wrapperTextContent !== null &&
        wrapperElement.textContent !== state.wrapperTextContent
      )
    }
    if (record.type !== "childList") return false
    const added = [...record.addedNodes]
    const removed = [...record.removedNodes]
    if (added.length === 0 && removed.length === 0) return false
    return (
      added.every((node) => this.isExtensionUtilityNode(node)) &&
      removed.every((node) => this.isExtensionUtilityNode(node) && wasNodeRemovedByExtension(node))
    )
  }

  /**
   * When the SITE removes a subtree containing our error UI or spinners, none
   * of the extension's cleanup paths run: the React root never unmounts and
   * its window.matchMedia listener + store subscription pin the detached
   * subtree forever; infinite spinner animations likewise root their targets.
   */
  private cleanupDetachedTranslationArtifacts(removedNodes: NodeList): void {
    for (const node of removedNodes) {
      if (!isHTMLElement(node) || node.isConnected) continue
      if (wasNodeRemovedByExtension(node)) continue
      if (node.classList.contains(REACT_SHADOW_HOST_CLASS)) {
        removeReactShadowHost(node)
        continue
      }
      if (!node.firstElementChild) continue
      node
        .querySelectorAll<HTMLElement>(`.${REACT_SHADOW_HOST_CLASS}`)
        .forEach((host) => removeReactShadowHost(host))
      node
        .querySelectorAll<HTMLElement>(`.${SPINNER_CLASS}`)
        .forEach((spinner) => cancelSpinnerAnimation(spinner))
    }
  }

  /**
   * Re-check the shadow hosts enclosing an isolated observer before its records
   * are processed.
   *
   * Document observers cannot cross shadow boundaries, so isolated observers stay
   * registered even while their host is blocked. Sibling selectors and other
   * external CSS can reveal such a host without mutating it or any of its
   * ancestors, so the enclosing chain has to be re-tested per batch rather than
   * trusted from registration time.
   *
   * Returns `null` when the caller must abandon the batch (a host is still
   * blocked, config is missing, or the session moved on). Otherwise returns the
   * config it had to resolve — the caller reuses it instead of fetching twice —
   * and the host whose reveal this call recovered, if any.
   *
   * Side effect: when a host is still blocked this defers the caller's
   * `staleTranslatedSources` into `blockedStaleSources`, so they are retried
   * once a later batch observes the reveal.
   */
  private async resolveShadowObservationGate(
    observationRoot: HTMLElement | ShadowRoot,
    hostRecords: MutationRecord[],
    staleTranslatedSources: Set<HTMLElement>,
    sessionVersion: number,
  ): Promise<{ config?: Config; revealedRoot?: HTMLElement } | null> {
    const shadowWalkRoots: HTMLElement[] = []
    let root = observationRoot.getRootNode()
    while (root instanceof ShadowRoot) {
      if (isHTMLElement(root.host)) shadowWalkRoots.unshift(root.host)
      root = root.host.getRootNode()
    }
    if (shadowWalkRoots.length === 0) return {}

    // The top-level shadow child holding these records can also be blocked,
    // independently of the enclosing shadow hosts. Its host's state can hide or
    // show it with no mutation on it (`:host([expanded])` CSS).
    if (isHTMLElement(observationRoot)) shadowWalkRoots.push(observationRoot)
    const config = await getLocalConfig()
    if (!config) {
      log.error("Global config is not initialized")
      return null
    }
    if (!this.isPageTranslating || this.translationSessionVersion !== sessionVersion) return null

    let revealedRoot: HTMLElement | undefined
    for (const host of shadowWalkRoots) {
      if (hasNoWalkAncestor(host, config) || this.isWalkBlockedElement(host, config)) {
        this.cacheWalkBlockedElement(host)
        staleTranslatedSources.forEach((source) => this.blockedStaleSources.add(source))
        // A hidden tree may itself receive more isolated roots. Register
        // them too, without labeling or translating any of their content.
        for (const record of hostRecords) {
          if (record.type !== "childList") continue
          for (const node of record.addedNodes) {
            if (isHTMLElement(node)) this.observeIsolatedDescendantsMutations(node, config)
          }
        }
        return null
      }
      if (this.walkBlockedElementsCache.has(host)) {
        revealedRoot ??= host
      }
    }

    if (revealedRoot) {
      shadowWalkRoots.forEach((host) => this.walkBlockedElementsCache.delete(host))
      // Also recover on a characterData-only first update, before the
      // ordinary fast path rejects text with no registered translation.
      void this.observeTopLevelParagraphs(revealedRoot, config)
      this.observeIsolatedDescendantsMutations(revealedRoot, config)
    }
    return { config, revealedRoot }
  }

  private async handleMutationRecords(
    records: MutationRecord[],
    observationRoot: HTMLElement | ShadowRoot,
  ): Promise<void> {
    const sessionVersion = this.translationSessionVersion
    const hostRecords: MutationRecord[] = []
    for (const record of records) {
      if (record.type === "childList") {
        // Must run before the first await: carrying is only invisible while
        // layout has not seen the rewrite yet.
        if (this.isPageTranslating && this.walkId) {
          carryTranslationsAcrossRewrite(record, this.walkId)
        }
        this.cleanupDetachedTranslationArtifacts(record.removedNodes)
        this.noteWipedWrappers(record)
      }
      if (!this.isSelfInflictedRecord(record)) hostRecords.push(record)
    }
    if (hostRecords.length === 0) return

    // Serialize traversal-driven handling behind the initial chunked walk so
    // a mutation-path sync walk never races the sliced startup walk over the
    // same subtree. Records are static snapshots, so deferring is safe; the
    // detached-artifact cleanup above already ran promptly.
    if (this.initialWalkDone) {
      await this.initialWalkDone
      if (!this.isPageTranslating || this.translationSessionVersion !== sessionVersion) return
    }

    const staleTranslatedSources = new Set<HTMLElement>()
    for (const record of hostRecords) {
      const staleSource = findStaleBilingualLayoutSource(record.target)
      if (staleSource) staleTranslatedSources.add(staleSource)
      // In-place-swapped anchors must also recover after host edits.
      const staleAnchor = findStaleTranslationOnlyAnchor(record.target)
      if (staleAnchor) staleTranslatedSources.add(staleAnchor)
      const heldSource = this.findHeldSource(record.target)
      if (heldSource) staleTranslatedSources.add(heldSource)
    }
    staleTranslatedSources.forEach((source) => {
      const nextVersion = (this.translatedSourceMutationVersions.get(source) ?? 0) + 1
      this.translatedSourceMutationVersions.set(source, nextVersion)
    })

    const gate = await this.resolveShadowObservationGate(
      observationRoot,
      hostRecords,
      staleTranslatedSources,
      sessionVersion,
    )
    if (!gate) return
    const { config: mutationConfig, revealedRoot } = gate

    const needsTraversalHandling = hostRecords.some((record) => record.type !== "characterData")
    if (
      staleTranslatedSources.size === 0 &&
      this.blockedStaleSources.size === 0 &&
      !needsTraversalHandling
    )
      return

    const config = mutationConfig ?? (await getLocalConfig())
    if (!config) {
      log.error("Global config is not initialized")
      return
    }
    if (!this.isPageTranslating || this.translationSessionVersion !== sessionVersion) return

    // A reveal can mutate an ancestor or a CSS-controlling sibling rather than
    // the edited source. Retry pending sources on the next observable update.
    for (const source of this.blockedStaleSources) {
      if (source.isConnected && this.isSourceWalkBlocked(source, config)) continue
      this.blockedStaleSources.delete(source)
      if (source.isConnected) staleTranslatedSources.add(source)
    }

    // Recovery already walked and registered the whole enclosing tree. Still
    // refresh stale translations below, but do not walk each addition again.
    const traversalRecords = revealedRoot ? [] : hostRecords
    for (const rec of traversalRecords) {
      if (rec.type === "childList") {
        this.unobserveRemovedGates(rec)
        // A node added inside an already-registered bilingual source is that
        // source's business, never a translation unit of its own. Walking it as
        // a fresh walk root recomputes "top-level paragraph" relative to the
        // addition, so an inline span promotes itself to a unit and gets a
        // second wrapper inside the enclosing one; Google Search's citation
        // hover then unwraps its decorator preserving children and the
        // duplicate stays (#2185).
        //
        // Skipping strands nothing — see findEnclosingBilingualLayoutSource for
        // the current/stale duality that makes this safe. Shadow text is
        // invisible to collectHostText, so isolated trees inside the addition
        // are still discovered and scanned.
        if (findEnclosingBilingualLayoutSource(rec.target) || this.findHeldSource(rec.target)) {
          rec.addedNodes.forEach((node) => {
            if (isHTMLElement(node)) {
              this.observeIsolatedDescendantsMutations(node, config, { scanIsolatedTrees: true })
            }
          })
          continue
        }
        rec.addedNodes.forEach((node) => {
          if (isHTMLElement(node)) {
            this.addWalkBlockedElements(node, config)
            void this.observeTopLevelParagraphs(node, config)
            this.observeIsolatedDescendantsMutations(node, config)
          }
        })
      } else if (this.isWalkabilityAttributeMutation(rec)) {
        const el = rec.target
        if (!isHTMLElement(el)) continue
        for (const unblocked of this.collectNewlyWalkableSubtrees(el, config)) {
          void this.observeTopLevelParagraphs(unblocked, config)
          // A blocked addition under a current source can skip isolated-tree
          // registration. Observe future shadow mutations when it unblocks.
          // Descendant hosts may still be blocked after this ancestor opens.
          this.observeIsolatedDescendantsMutations(unblocked, config)
        }
      }
    }

    await Promise.all(
      [...staleTranslatedSources].map((source) =>
        this.retranslateChangedSource(source, config, sessionVersion),
      ),
    )
  }

  private isSourceWalkBlocked(source: HTMLElement, config: Config): boolean {
    let current = source
    while (true) {
      if (hasNoWalkAncestor(current, config) || this.isWalkBlockedElement(current, config))
        return true
      const root = current.getRootNode()
      if (!(root instanceof ShadowRoot) || !isHTMLElement(root.host)) return false
      current = root.host
    }
  }

  private async retranslateChangedSource(
    source: HTMLElement,
    config: Config,
    sessionVersion: number,
  ): Promise<void> {
    const walkId = this.walkId
    const refreshingSources = this.refreshingTranslatedSources
    const mutationVersions = this.translatedSourceMutationVersions
    if (
      !this.isPageTranslating ||
      this.translationSessionVersion !== sessionVersion ||
      !walkId ||
      !source.isConnected ||
      refreshingSources.has(source)
    ) {
      return
    }
    const providerId = getPageTranslationProviderId(config)
    const sameProvider = providerId === this.pageProviderId
    this.pageProviderId = providerId
    if (this.builtInAiRefused) {
      if (sameProvider && this.isRefusedOn(providerId)) {
        this.holdForRefusal(source)
        return
      }
      // Not the provider this session took the refusal for, or none that refuses this way:
      // the hold ends, and this source goes on below.
      this.sourcesHeldByRefusal.delete(source)
      void this.endRefusalHold(config, sessionVersion)
    }

    refreshingSources.add(source)
    let handledVersion = 0
    let passes = 0
    try {
      do {
        if (this.isSourceWalkBlocked(source, config)) {
          this.blockedStaleSources.add(source)
          return
        }
        const text = collectSourceTextBeforeSwaps(source)
        const retranslated = this.retranslatedTexts.get(source)
        const numbersOnly =
          retranslated !== undefined && changedOnlyInNumbers(retranslated.text, text)
        if (
          numbersOnly &&
          retranslated.numberOnlyPasses >= PageTranslationManager.MAX_NUMBER_ONLY_PASSES
        ) {
          this.adoptReplacedSwapNodes(source)
          const shown =
            (showsFinishedTranslation(source) || this.restoreWipedTranslation(source, text)) &&
            swapsCoverText(source)
          const wait = shown ? 0 : this.unshownRetryWait(retranslated)
          if (shown || wait > 0) {
            // Only its numbers keep changing: leave it as it is.
            if (!shown) this.scheduleUnshownRetry(source, sessionVersion, wait)
            if (!hasRegisteredTranslation(source)) {
              this.unwatchedNumberCappedSources.add(source)
            }
            handledVersion = mutationVersions.get(source) ?? 0
            return
          }
        }
        this.unwatchedNumberCappedSources.delete(source)
        if (!this.consumeRetranslationBudget(source)) {
          // Budget exhausted: converge later instead of looping now (#1831).
          this.scheduleRetranslateRetry(source, sessionVersion)
          return
        }
        this.retranslatedTexts.set(source, {
          text,
          numberOnlyPasses: (retranslated?.numberOnlyPasses ?? 0) + (numbersOnly ? 1 : 0),
          sentAt: Date.now(),
        })
        this.restoredTexts.delete(source)
        passes += 1
        handledVersion = mutationVersions.get(source) ?? 0
        if (config.pageTranslation.mode === "translationOnly") {
          // Swapped-anchor staleness: translateNodes routes to the
          // translationOnly path, which restores surviving swaps first so the
          // provider sees current host text, then re-swaps. Keyed on the MODE,
          // not on anchor-state presence — a scheduled retry must never insert
          // bilingual wrappers into a translationOnly session.
          await translateNodes([source], walkId, false, config)
        } else {
          walkAndLabelElement(source, walkId, config)
          await translateNodesBilingualMode([source], walkId, config)
        }
      } while (
        !this.isRefusedOn(providerId) &&
        this.isPageTranslating &&
        this.translationSessionVersion === sessionVersion &&
        this.walkId === walkId &&
        source.isConnected &&
        (mutationVersions.get(source) ?? 0) !== handledVersion &&
        passes < PageTranslationManager.MAX_REFRESH_PASSES
      )
      if (
        this.isPageTranslating &&
        this.translationSessionVersion === sessionVersion &&
        this.walkId === walkId &&
        source.isConnected &&
        (mutationVersions.get(source) ?? 0) !== handledVersion
      ) {
        if (this.isRefusedOn(providerId)) {
          this.holdForRefusal(source)
        } else {
          // Still dirty after the pass cap — defer the follow-up.
          this.scheduleRetranslateRetry(source, sessionVersion)
        }
      }
    } finally {
      refreshingSources.delete(source)
      if (mutationVersions.get(source) === handledVersion) {
        mutationVersions.delete(source)
      }
    }
  }

  /**
   * React and Vue rewrite a string child on every update, with textContent or nodeValue,
   * which takes out our bilingual wrapper or our swapped translation with the old text;
   * carryTranslationsAcrossRewrite can't bring a wrapper back once the numbers differ. At
   * the number cap the finished translation goes back, and no request is made if the source
   * then shows all it says translated (`swapsCoverText`). A wrapper goes back once per new
   * source text: a site that strips foreign nodes whenever they appear would otherwise
   * fight this forever, where a framework's rewrite always brings new text, and carry
   * already moves a wrapper across a rewrite of the same text. A swap for the same text
   * again counts against the retranslation budget: a page that sets the same text on a
   * timer gets its translation back each time, and one that undoes our write is held to the
   * rate of the passes this stands in for. When it doesn't go back, `takeDownRewrittenGaps`
   * keeps a translationOnly swap from showing part of it beside the site's new text.
   */
  private restoreWipedTranslation(source: HTMLElement, text: string): boolean {
    const again = text === this.restoredTexts.get(source)
    const restored =
      (!again && this.restoreWipedWrapper(source)) || this.restoreRewrittenSwaps(source, again)
    if (restored) this.restoredTexts.set(source, text)
    else this.takeDownRewrittenGaps(source)
    return restored
  }

  /**
   * A translationOnly swap puts the translation of a gap (`collectGapTextNodes`) whole into
   * the gap's first text node and blanks the others, so a value the site writes into one of
   * them reads as part of our old sentence. The same swap's other nodes in that gap go back
   * to their originals, and it reads as the site wrote it. Everything else keeps its
   * translation: a gap the site didn't write into, such as the text around a price in an
   * element of its own, and another swap whose text nodes stand beside this one's, such as
   * the paragraph before a blank line. When a node the swap wrote is gone and the swap has
   * taken no new one for it (`adoptReplacedSwapNodes`), nothing says which gap it stood in,
   * and the whole swap goes back: what is left of it would show the old number with the
   * live one after it, or the number alone with its sentence blanked.
   */
  private takeDownRewrittenGaps(source: HTMLElement): void {
    for (const record of getTranslationOnlyAnchorState(source)?.swaps ?? []) {
      const written = record.items.filter((item) => item.translatedValue !== item.originalValue)
      const gaps = new Set<Node>(
        written.some((item) => !item.node.isConnected)
          ? record.items.map((item) => item.node)
          : written
              .filter((item) => !holdsSwappedText(item))
              .flatMap((item) => collectGapTextNodes(item.node)),
      )
      let restored = false
      for (const item of record.items) {
        const { node, originalValue } = item
        if (
          !gaps.has(node) ||
          !node.isConnected ||
          !holdsSwappedText(item) ||
          node.data === originalValue
        ) {
          continue
        }
        markExtensionDrivenCharacterData(node, originalValue)
        node.data = originalValue
        restored = true
      }
      if (restored) refreshTranslationOnlySwapRecordExpectedText(record)
    }
  }

  /**
   * Vue sets textContent on an element whose only child is text, plain scripts do the same
   * or set innerHTML, and React re-mounts a keyed element: the text nodes a swap wrote are
   * gone, and new ones hold the site's text. The planner swaps every text node of a run or
   * none, so a swap's items are its run's text nodes, in order. When the run's text nodes
   * still pair off with them, each new one reading as its item's original but for numbers,
   * the items take the new nodes. From there they are nodes the site rewrote, which
   * `restoreRewrittenSwaps` and `takeDownRewrittenGaps` handle.
   */
  private adoptReplacedSwapNodes(source: HTMLElement): void {
    const swaps = getTranslationOnlyAnchorState(source)?.swaps ?? []
    for (const record of swaps) {
      if (record.items.every((item) => item.node.isConnected)) continue
      const runNodes = this.findRunNodes(record, source, swaps.length === 1)
      if (!runNodes) continue
      const swapped = new Set<Node>(record.items.map((item) => item.node))
      const texts = collectSourceTextNodes(runNodes, (node) => swapped.has(node))
      if (
        texts.length !== record.items.length ||
        !record.items.every((item, index) => {
          const text = texts[index]!
          return (
            text === item.node ||
            (!item.node.isConnected &&
              !swapped.has(text) &&
              (text.data === item.originalValue ||
                changedOnlyInNumbers(item.originalValue, text.data)))
          )
        })
      ) {
        continue
      }
      record.items.forEach((item, index) => {
        item.node = texts[index]!
      })
      record.runNodes = runNodes
    }
  }

  /**
   * Where a swap's run is now. Its own top-level nodes say, while they are all in place.
   * Once the site replaced one, the source's children are the only lead, and only when this
   * swap is the one it holds. They can be more than the run, a block child with text for
   * one: then the caller's pairing fails, and nothing is taken.
   */
  private findRunNodes(
    record: TranslationOnlySwapRecord,
    source: HTMLElement,
    isOnlySwap: boolean,
  ): ChildNode[] | undefined {
    if (record.runNodes.every((node) => node.isConnected)) return record.runNodes
    if (!isOnlySwap) return undefined
    return [...source.childNodes].filter(
      (node) =>
        isTextNode(node) ||
        (isHTMLElement(node) && !node.classList.contains(CONTENT_WRAPPER_CLASS)),
    )
  }

  /**
   * Back where the site took it out from, inside the element it rewrote, with the numbers
   * it had: the original beside it shows the current ones. A wrapper holding React UI stays
   * out, as carry leaves it: its root was unmounted when the site removed it.
   */
  private restoreWipedWrapper(source: HTMLElement): boolean {
    const state = getBilingualTranslationStateForSource(source)
    const wrapper = state?.wrapper
    const placement = wrapper ? this.wipedWrapperPlacements.get(wrapper) : undefined
    if (
      !wrapper ||
      !placement ||
      wrapper.isConnected ||
      state.wrapperTextContent === null ||
      wrapper.textContent !== state.wrapperTextContent ||
      wrapper.querySelector(
        `.${SPINNER_CLASS}, .${REACT_SHADOW_HOST_CLASS}, .${TRANSLATION_ERROR_CONTAINER_CLASS}`,
      ) ||
      !placement.parent.isConnected ||
      !source.contains(placement.parent)
    ) {
      return false
    }
    const { parent, before } = placement
    parent.insertBefore(wrapper, before?.parentNode === parent ? before : null)
    return true
  }

  /**
   * Puts our translation back into the swapped nodes the site set to the text we translated
   * or rewrote with new numbers alone, with the site's numbers in it: translationOnly shows
   * no original beside it, so old numbers would read as current. Each number that changed
   * must appear in the translation once, as the site wrote it, and nowhere else in the
   * source unchanged; otherwise it returns false and the source counts as showing none. The
   * site's values become the rewritten nodes' originals, so a restore or the next
   * retranslation reads the current source. `again` charges the retranslation budget; see
   * `restoreWipedTranslation`.
   */
  private restoreRewrittenSwaps(source: HTMLElement, again: boolean): boolean {
    const anchor = getTranslationOnlyAnchorState(source)
    if (!anchor) return false
    const swapped = anchor.swaps.flatMap((record) => record.items)
    // A node we wrote that is gone took part of the translation with it. One we left as it
    // was took nothing, and has no say here.
    if (
      swapped.some((item) => !item.node.isConnected && item.translatedValue !== item.originalValue)
    ) {
      return false
    }
    const items = swapped.filter((item) => item.node.isConnected)
    const rewritten = items.filter(
      (item) => !holdsSwappedText(item) && item.translatedValue !== item.originalValue,
    )
    const pairs = new Map<string, string>()
    if (
      rewritten.length === 0 ||
      !items.every((item) =>
        rewritten.includes(item)
          ? (item.node.data === item.originalValue ||
              changedOnlyInNumbers(item.originalValue, item.node.data)) &&
            pairNumbers(item.originalValue, item.node.data, pairs)
          : // A number that stays as it was elsewhere conflicts with one that changed, so the
            // translation's copy of it is never taken for the changed one.
            !holdsSwappedText(item) || pairNumbers(item.originalValue, item.originalValue, pairs),
      ) ||
      rewritten.some((item) => replaceNumbers(item.originalValue, pairs) !== item.node.data)
    ) {
      return false
    }
    const replaced = new Map<string, number>()
    const updates = items
      .filter((item) => holdsSwappedText(item) || rewritten.includes(item))
      .map((item) => ({ item, translation: replaceNumbers(item.translatedValue, pairs, replaced) }))
    if (
      [...pairs].some(([old, next]) => old !== next && replaced.get(old) !== 1) ||
      (again && !this.consumeRetranslationBudget(source))
    ) {
      return false
    }
    for (const { item, translation } of updates) {
      if (rewritten.includes(item)) item.originalValue = item.node.data
      item.translatedValue = translation
      if (item.node.data === translation) continue
      markExtensionDrivenCharacterData(item.node, translation)
      item.node.data = translation
    }
    anchor.swaps.forEach(refreshTranslationOnlySwapRecordExpectedText)
    return true
  }

  private noteWipedWrappers(record: MutationRecord): void {
    for (const node of record.removedNodes) {
      if (
        isHTMLElement(node) &&
        node.classList.contains(CONTENT_WRAPPER_CLASS) &&
        !wasNodeRemovedByExtension(node)
      ) {
        this.wipedWrapperPlacements.set(node, { parent: record.target, before: record.nextSibling })
      }
    }
  }

  private unshownRetryWait(retranslated: RetranslatedText): number {
    return retranslated.sentAt + PageTranslationManager.UNSHOWN_NUMBER_ONLY_RETRY_MS - Date.now()
  }

  private scheduleUnshownRetry(source: HTMLElement, sessionVersion: number, wait: number): void {
    if (this.unshownRetryTimers.has(source)) return
    const timer = setTimeout(() => {
      this.unshownRetryTimers.delete(source)
      void this.retryUnshownSource(source, sessionVersion)
    }, wait)
    this.unshownRetryTimers.set(source, timer)
  }

  private async retryUnshownSource(source: HTMLElement, sessionVersion: number): Promise<void> {
    if (!source.isConnected || (showsFinishedTranslation(source) && swapsCoverText(source))) {
      return
    }
    const retranslated = this.retranslatedTexts.get(source)
    const wait = retranslated ? this.unshownRetryWait(retranslated) : 0
    if (wait > 0) {
      // A change sent it again meanwhile.
      this.scheduleUnshownRetry(source, sessionVersion, wait)
      return
    }
    const config = await getLocalConfig()
    if (!config || !this.isPageTranslating || this.translationSessionVersion !== sessionVersion) {
      return
    }
    await this.retranslateChangedSource(source, config, sessionVersion)
  }

  /**
   * A source in `unwatchedNumberCappedSources` or `sourcesHeldByRefusal` (see each).
   * translation-state may know nothing of it, with its translation dropped or taken down,
   * so the mutation handler asks here, both to mark it stale and to keep additions inside
   * it from being walked as units of their own (#2185).
   */
  private findHeldSource(node: Node): HTMLElement | undefined {
    let current = node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement
    while (current) {
      if (
        this.unwatchedNumberCappedSources.has(current) ||
        this.sourcesHeldByRefusal.has(current)
      ) {
        return current
      }
      current = current.parentElement
    }
    return undefined
  }

  private consumeRetranslationBudget(source: HTMLElement): boolean {
    const now = Date.now()
    const budget = this.retranslationBudgets.get(source)
    if (!budget || now - budget.windowStart > PageTranslationManager.RETRANSLATE_WINDOW_MS) {
      this.retranslationBudgets.set(source, { windowStart: now, passes: 1 })
      return true
    }
    if (budget.passes >= PageTranslationManager.MAX_PASSES_PER_WINDOW) return false
    budget.passes += 1
    return true
  }

  private scheduleRetranslateRetry(source: HTMLElement, sessionVersion: number): void {
    let retry = this.retranslateRetries.get(source)
    if (!retry) {
      const debounced = debounce(() => {
        this.pendingRetranslateRetries.delete(debounced)
        void this.runScheduledRetranslate(source, sessionVersion)
      }, PageTranslationManager.RETRANSLATE_RETRY_DEBOUNCE_MS) as unknown as DebouncedRetry
      retry = debounced
      this.retranslateRetries.set(source, retry)
    }
    this.pendingRetranslateRetries.add(retry)
    retry()
  }

  private async runScheduledRetranslate(
    source: HTMLElement,
    sessionVersion: number,
  ): Promise<void> {
    if (!this.isPageTranslating || this.translationSessionVersion !== sessionVersion) return
    // No pending mutation version means the source converged in the meantime.
    if (this.translatedSourceMutationVersions.get(source) === undefined) return
    const config = await getLocalConfig()
    if (!config) return
    if (!this.isPageTranslating || this.translationSessionVersion !== sessionVersion) return
    await this.retranslateChangedSource(source, config, sessionVersion)
  }

  private isWalkabilityAttributeMutation(record: MutationRecord): boolean {
    return (
      record.type === "attributes" &&
      (record.attributeName === "style" ||
        record.attributeName === "class" ||
        record.attributeName === "hidden" ||
        record.attributeName === "aria-hidden")
    )
  }

  /**
   * Recursively find and observe shadow roots and iframes in an element and its descendants
   * These can't be found as top level paragraph elements because isolated shadow roots and iframes are not
   * considered as part of the document.
   */
  private observeIsolatedDescendantsMutations(
    element: HTMLElement,
    config?: Config,
    options: { scanIsolatedTrees?: boolean } = {},
  ): void {
    // Always discover observers: external CSS dependencies can reveal a host
    // without a mutation on the host or its ancestors. Only scanning is gated.
    const canScan = !config || !hasNoWalkAncestor(element, config)

    const visit = (current: HTMLElement, ancestorsWalkable: boolean): void => {
      let walkable = ancestorsWalkable
      if (config && ancestorsWalkable && this.isWalkBlockedElement(current, config)) {
        this.cacheWalkBlockedElement(current)
        walkable = false
      }

      if (current.shadowRoot) {
        this.observeMutations(current.shadowRoot, config)
        // Only the current-source shortcut needs a separate isolated walk.
        // The walker already crosses nested shadow roots, so recursive
        // observer registration above must not scan those subtrees again.
        if (config && options.scanIsolatedTrees && walkable) {
          for (const child of current.shadowRoot.children) {
            if (isHTMLElement(child)) void this.observeTopLevelParagraphs(child, config)
          }
        }
      }

      for (const child of current.children) {
        if (isHTMLElement(child)) visit(child, walkable)
      }
    }
    visit(element, canScan)
  }
}
