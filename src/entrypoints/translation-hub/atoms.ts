import type { LanguageTag } from "@read-frog/definitions"
import type { Config } from "@/types/config/config"
import { atom } from "jotai"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { filterEnabledProvidersConfig, getTranslateProvidersConfig } from "@/utils/config/helpers"
import {
  doesProviderSupportsCapability,
  resolveProviderRefForCapability,
} from "@/utils/providers/provider-registry"

// === Language preferences (null follows the extension language setting) ===

export const sourceLangCodeAtom = atom(
  (get) => {
    return (
      get(configFieldsAtomMap.translationHub).sourceCode ??
      get(configFieldsAtomMap.language).sourceCode
    )
  },
  (_get, set, value: LanguageTag | "auto") =>
    set(configFieldsAtomMap.translationHub, { sourceCode: value }),
)

export const targetLangCodeAtom = atom(
  (get) => {
    return (
      get(configFieldsAtomMap.translationHub).targetCode ??
      get(configFieldsAtomMap.language).targetCode
    )
  },
  (_get, set, value: LanguageTag) => set(configFieldsAtomMap.translationHub, { targetCode: value }),
)

// === Input Atom ===
const inputTextValueAtom = atom("")

/**
 * The input's text. Other text ends the AI action run on the old text for good: kept out of
 * sight, the run would come back with its text, after an undo or when the side panel follows
 * the same selection again, and its cards would send every model's request again.
 */
export const inputTextAtom = atom(
  (get) => get(inputTextValueAtom),
  (get, set, text: string) => {
    set(inputTextValueAtom, text)
    const run = get(hubActionRunAtom)
    if (run && run.inputText !== text) set(hubActionRunAtom, null)
  },
)

// === Detected Source LangCode (from input text) ===
export const detectedSourceLangCodeAtom = atom<LanguageTag | null>(null)

/** Named after the empty input, which detects as nothing but still has to name the auto row. */
const FALLBACK_DETECTED_LANG_CODE: LanguageTag = "en"

/**
 * The language the auto row stands for: what the source selector reads while `auto` is
 * selected, and so also what `auto` hands over when the two languages swap.
 */
export const detectedLangCodeAtom = atom(
  (get) => get(detectedSourceLangCodeAtom) ?? FALLBACK_DETECTED_LANG_CODE,
)

// === Selected Provider IDs (null follows enabled local translation providers) ===
/**
 * Whether the hub can keep a selected provider: an enabled translate provider
 * of the user's, or any Built-in AI model. A model the server no longer lists
 * stays selected, so its card can say it cannot run instead of vanishing.
 */
export function isAvailableHubProviderId(
  config: Pick<Config, "providersConfig">,
  providerId: string,
): boolean {
  return doesProviderSupportsCapability("pageTranslation", config.providersConfig, providerId, {
    requireEnable: true,
  })
}

export const selectedProviderIdsAtom = atom(
  (get) => {
    const ids = get(configFieldsAtomMap.translationHub).selectedProviderIds
    const providersConfig = get(configFieldsAtomMap.providersConfig)
    if (ids === null) {
      return filterEnabledProvidersConfig(getTranslateProvidersConfig(providersConfig)).map(
        (provider) => provider.id,
      )
    }
    return [...new Set(ids)].filter((id) => isAvailableHubProviderId({ providersConfig }, id))
  },
  (_get, set, ids: string[]) =>
    set(configFieldsAtomMap.translationHub, { selectedProviderIds: ids }),
)

// === Translation Card UI State ===
// By provider: a model's translation card and its AI action card fold together.
export const translationCardExpandedStateAtom = atom<Record<string, boolean>>({})

// === Derived: Selected Provider Refs (read-only) ===
export const selectedProvidersAtom = atom((get) => {
  const ids = get(selectedProviderIdsAtom)
  const providersConfig = get(configFieldsAtomMap.providersConfig)
  return ids
    .map((id) => resolveProviderRefForCapability("pageTranslation", providersConfig, id))
    .filter((provider) => provider !== null)
})

// === Write-Only Action Atom (only for operations that touch multiple atoms) ===
export const exchangeLangCodesAtom = atom(null, (get, set) => {
  const source = get(sourceLangCodeAtom)
  const target = get(targetLangCodeAtom)
  // `auto` is no language to hand to the target side, so it hands over the one the source
  // selector was reading — the detected one — and the swap stays what the eye saw.
  void set(configFieldsAtomMap.translationHub, {
    sourceCode: target,
    targetCode: source === "auto" ? get(detectedLangCodeAtom) : source,
  })
})

// === Translation Request (Command Pattern) ===
// When translate button is clicked, store snapshot here. Cards watch timestamp to trigger.
export interface TranslateRequest {
  inputText: string
  sourceLanguage: LanguageTag | "auto"
  targetLanguage: LanguageTag
  timestamp: number
  promptConfig: Config["pageTranslation"]["customPromptsConfig"]
}

export const translateRequestAtom = atom<TranslateRequest | null>(null)

// === AI Action Run (in memory) ===
/** An AI action run on text selected in the input, by every selected model that runs actions. */
export interface HubActionRun {
  /**
   * Counts the page's runs, ended ones too: each run makes its cards' requests anew, and its id
   * keys the read-aloud language picked for its selection.
   */
  id: number
  actionId: string
  /** The action's name when it ran: its tab keeps it if the action is deleted meanwhile. */
  actionName: string
  /** The input as it read when the action ran. */
  inputText: string
  selectionText: string
  /** The blank-line blocks of the input that the selection touches. */
  paragraphsText: string
  sourceLanguage: LanguageTag | "auto"
  targetLanguage: LanguageTag
}

/** Ended by other text in the input (`inputTextAtom`). */
export const hubActionRunAtom = atom<HubActionRun | null>(null)

/** Which results show while there is a run: the translations, or the action's. */
export const hubResultViewAtom = atom<"translation" | "action">("translation")

/** The results showing: the action's only while there is a run to show. */
export const shownHubResultViewAtom = atom((get) =>
  get(hubActionRunAtom) ? get(hubResultViewAtom) : "translation",
)

/** Kept when the run ends, so that no later run takes its id again. */
const lastHubActionRunIdAtom = atom(0)

/** Starts a run in place of the one before, if any, and shows its results. */
export const startHubActionRunAtom = atom(null, (get, set, run: Omit<HubActionRun, "id">) => {
  const id = get(lastHubActionRunIdAtom) + 1
  set(lastHubActionRunIdAtom, id)
  set(hubActionRunAtom, { ...run, id })
  set(hubResultViewAtom, "action")
})
