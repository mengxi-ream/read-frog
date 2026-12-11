import type { LanguageTag } from "@read-frog/definitions"
import type { LayoutSpeakOptions, SpeakAdapter, SpeakLabels } from "@read-frog/layout-engine/dom"
import type { ReadAloudSelection } from "@/components/read-aloud-language/use-read-aloud-selection"
import type { SpeechLanguage } from "@/hooks/use-text-to-speech"
import type { SurfaceByFeature } from "@/types/analytics"
import type { TTSConfig } from "@/types/config/tts"
import type { ReadAloudLanguage } from "@/utils/read-aloud/language"
import { resolveLanguageForSpeech } from "@read-frog/definitions"
import { useAtomValue } from "jotai"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react"
import { useTextToSpeech } from "@/hooks/use-text-to-speech"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { resolveCardTextLanguage } from "@/utils/read-aloud/language"

// Text-to-speech for the `[data-speak]` triggers of one rendered layout,
// through the extension's read-aloud (Edge TTS, or the Read Frog voice). One
// useTextToSpeech instance serves every trigger of the layout, so starting a
// trigger stops the previous one. A trigger whose language the layout names
// (`data-speak-lang`, or a `lang` around it) reads in that language's voice;
// any other text is the selection's or the answer's (resolveCardTextLanguage).

/**
 * The language a trigger reads `text` in: the one its layout names (`lang`),
 * else the language of the selection (`selectionText`, read in
 * `selectionLanguage`) or the answer's.
 */
export async function resolveTriggerLanguage(
  text: string,
  lang: string | undefined,
  selectionText: string,
  selectionLanguage: () => Promise<ReadAloudLanguage>,
  targetCode: LanguageTag,
): Promise<ReadAloudLanguage> {
  const named = resolveLanguageForSpeech(lang)
  if (named) return { language: named, source: "context" }
  return resolveCardTextLanguage(text, selectionText, await selectionLanguage(), targetCode)
}

/**
 * Whether a trigger reads `text` in `picked`, the language picked for the
 * selection: resolveTriggerLanguage's steps, with the pick as the selection's
 * language.
 */
export function triggerReadsPick(
  text: string,
  lang: string | undefined,
  selectionText: string,
  picked: LanguageTag,
  targetCode: LanguageTag,
): boolean {
  const pick: ReadAloudLanguage = { language: picked, source: "picked" }
  const read =
    resolveLanguageForSpeech(lang) ??
    resolveCardTextLanguage(text, selectionText, pick, targetCode).language
  return read === picked
}

interface LatestTTS {
  play: ReturnType<typeof useTextToSpeech>["play"]
  stop: () => void
  ttsConfig: TTSConfig
  resolveLanguage: (text: string, lang: string | undefined) => Promise<ReadAloudLanguage>
}

export interface ExtensionSpeak {
  /** For the layout's `[data-speak]` triggers. */
  options: LayoutSpeakOptions
  /**
   * Reads `text` with the triggers' reader, which stops whatever a trigger
   * reads. The layout doesn't know of the run, so its trigger shows idle; a
   * press on a trigger with the same text stops it, and so does the layout
   * going away. While a run of another trigger hasn't ended yet, though, the
   * layout stops that run first, and the press reads the text again.
   */
  read: (text: string, language: SpeechLanguage) => void
}

interface ExtensionSpeakAdapterOptions {
  surface?: SurfaceByFeature["text_to_speech"]
  // Reads the triggers the layout marks `data-speak-autoplay`, one after
  // another in order, once the layout is done. Where a layout is only
  // previewed, it stays off.
  autoplay?: boolean
  /** The selection the answer is about. */
  selection: ReadAloudSelection
  /** The language the answer is in. */
  targetCode: LanguageTag
}

export function useExtensionSpeakAdapter({
  surface = ANALYTICS_SURFACE.SELECTION_TOOLBAR,
  autoplay = false,
  selection,
  targetCode,
}: ExtensionSpeakAdapterOptions): ExtensionSpeak {
  const ttsConfig = useAtomValue(configFieldsAtomMap.tts)
  const { play, stop, isPlaying } = useTextToSpeech(surface)
  const selectionText = selection.source.text
  const resolveLanguage = useCallback(
    (text: string, lang: string | undefined) =>
      resolveTriggerLanguage(text, lang, selectionText, selection.resolve, targetCode),
    [selectionText, selection.resolve, targetCode],
  )
  const latestRef = useRef<LatestTTS>({ play, stop, ttsConfig, resolveLanguage })
  // The run waiting for its audio to start: a trigger shows "loading" until
  // useTextToSpeech reports the first chunk playing.
  const pendingStartRef = useRef<(() => void) | null>(null)
  // The text `read` reads, until its run ends or is stopped.
  const readingRef = useRef<{ text: string } | null>(null)

  useLayoutEffect(() => {
    latestRef.current = { play, stop, ttsConfig, resolveLanguage }
  })

  // Only the first start of a run counts: between chunks isPlaying drops back
  // to false while the next one is fetched, and the trigger stays "playing".
  // This relies on isPlaying being false whenever a new run starts, which
  // useTextToSpeech guarantees: stop() and the end of playback both reset it
  // before a run settles, and its play() stops whatever plays first.
  useLayoutEffect(() => {
    if (!isPlaying) return
    const onStart = pendingStartRef.current
    pendingStartRef.current = null
    onStart?.()
  }, [isPlaying])

  // A run `read` started ends with the card, as the layout's own runs do.
  useEffect(
    () => () => {
      if (readingRef.current) latestRef.current.stop()
    },
    [],
  )

  const adapter = useMemo<SpeakAdapter>(
    () => ({
      play(text, { lang, signal, onStart, autoplay: isAutoplay = false }) {
        const reading = readingRef.current
        readingRef.current = null
        // The trigger whose text `read` reads shows idle, so a press there
        // starts a run: it stops the reading instead, as on a playing trigger.
        if (reading?.text === text) {
          latestRef.current.stop()
          return Promise.resolve()
        }
        pendingStartRef.current = onStart
        const forget = () => {
          if (pendingStartRef.current === onStart) pendingStartRef.current = null
        }
        // An aborted run is over: a late start is not reported. The layout
        // calls stop() right after aborting, which silences it.
        signal.addEventListener("abort", forget, { once: true })
        const { play: playText, ttsConfig: config, resolveLanguage: resolve } = latestRef.current
        // useTextToSpeech reports failures with its own toast, except for a
        // run nobody pressed for; the rejection only has to end the run.
        return playText(text, config, {
          language: () => resolve(text, lang),
          quiet: isAutoplay,
          // The layout shows a trigger's state only for runs it starts here:
          // after the switch to the Read Frog voice, the trigger reads again.
          readAgainOnSwitch: false,
        }).finally(() => {
          signal.removeEventListener("abort", forget)
          forget()
        })
      },
      stop() {
        readingRef.current = null
        latestRef.current.stop()
      },
    }),
    [],
  )

  const read = useCallback((text: string, language: SpeechLanguage) => {
    const { play: playText, ttsConfig: config } = latestRef.current
    const reading = { text }
    readingRef.current = reading
    void playText(text, config, { language })
      .catch(() => {})
      .finally(() => {
        if (readingRef.current === reading) readingRef.current = null
      })
  }, [])

  // These keys replace the old speak button's tooltip.
  const speak = i18n.t("action.speak")
  const loading = i18n.t("speak.fetchingAudio")
  const playing = i18n.t("action.playing")
  const labels = useMemo<SpeakLabels>(
    () => ({ speak, loading, playing }),
    [speak, loading, playing],
  )

  const options = useMemo(() => ({ adapter, labels, autoplay }), [adapter, labels, autoplay])
  return useMemo(() => ({ options, read }), [options, read])
}
