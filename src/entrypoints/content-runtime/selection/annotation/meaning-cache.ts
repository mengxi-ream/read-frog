import type { SelectionToolbarTranslateRequestSlice } from "../selection-toolbar/atoms"
import type { MarkedText } from "@/utils/annotate"
import type { ResolvedProviderRef } from "@/utils/providers/provider-registry"
import { LANGUAGE_ENGLISH_NAMES } from "@read-frog/definitions"
import { resolveGlossaryTerms } from "@/utils/glossary/active-matcher"
import { Sha256Hex } from "@/utils/hash"
import { prepareTranslationText } from "@/utils/host/translate/text-preparation"
import { sendMessage } from "@/utils/message"
import { toSelectionPromptContext } from "@/utils/prompts/selection-context"
import { getTranslatePromptFromConfig } from "@/utils/prompts/translate"

function getProviderIdentity(provider: ResolvedProviderRef, reasoning: string | undefined): string {
  return provider.kind === "local"
    ? JSON.stringify(provider.config)
    : JSON.stringify({ providerId: provider.id, reasoning })
}

/**
 * What a meaning depends on: the provider as it is set up, and the prompt it gets, which has the
 * word, its paragraph, the language and the glossary's terms in it. Not the rest of the page: its
 * title and text are other ones each time it is opened, and the paragraph tells the sense.
 */
export async function getMeaningKey(
  { text, paragraph, sentence }: MarkedText,
  request: SelectionToolbarTranslateRequestSlice & { provider: ResolvedProviderRef },
  /** The level picked for selection translation on a Built-in AI model. */
  reasoning: string | undefined,
): Promise<string> {
  const { targetCode, sourceCode } = request.language
  const preparedText = prepareTranslationText(text)
  const { terms } = await resolveGlossaryTerms(preparedText, request.glossaryEnabled, targetCode)
  const { systemPrompt, prompt } = getTranslatePromptFromConfig(
    { customPromptsConfig: request.customPromptsConfig },
    LANGUAGE_ENGLISH_NAMES[targetCode],
    preparedText,
    {
      glossaryTerms: terms,
      selectionContext: toSelectionPromptContext([paragraph], text, sentence),
    },
  )
  return Sha256Hex(
    "meaning",
    getProviderIdentity(request.provider, reasoning),
    sourceCode,
    systemPrompt,
    prompt,
  )
}

/** The meanings this page has, or that are on their way, by their keys. */
const meanings = new Map<string, Promise<string | null>>()

/** The meaning under `key` without paying for it, or null. */
export async function getKnownMeaning(key: string): Promise<string | null> {
  return (
    meanings.get(key) ??
    (await sendMessage("getCachedTranslation", { hash: key }).catch(() => null))
  )
}

/** Loads the meaning under `key`, unless it is there or on its way, and keeps it past this page. */
export function loadMeaningOnce(
  key: string,
  load: () => Promise<string | null>,
): Promise<string | null> {
  const known = meanings.get(key)
  if (known) return known
  const loading = load().then((meaning) => {
    if (meaning === null) meanings.delete(key)
    else void sendMessage("cacheTranslation", { hash: key, translation: meaning }).catch(() => {})
    return meaning
  })
  meanings.set(key, loading)
  return loading
}
