import type { ReactNode } from "react"
import type { TTSVoice } from "@/types/config/tts"
import type { I18nKey } from "@/utils/i18n"
import {
  IconAlertCircle,
  IconLoader2,
  IconPlayerPlayFilled,
  IconPlayerStopFilled,
} from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { useTextToSpeech } from "@/hooks/use-text-to-speech"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { getVoicePreviewSample } from "./voice-preview-sample"

type PreviewStatus = "idle" | "loading" | "playing" | "failed"

interface VoicePreview {
  /** The voice `status` is about; the others are idle. */
  voice: TTSVoice | null
  status: PreviewStatus
  toggle: (voice: TTSVoice) => void
}

const VoicePreviewContext = createContext<VoicePreview | null>(null)

/** Plays one voice of the list inside it at a time. Unmounting with the list stops it. */
export function VoicePreviewProvider({ children }: { children: ReactNode }) {
  const ttsConfig = useAtomValue(configFieldsAtomMap.tts)
  const { play, stop, isFetching, isPlaying, error } = useTextToSpeech(
    ANALYTICS_SURFACE.TTS_SETTINGS,
  )
  const [voice, setVoice] = useState<TTSVoice | null>(null)
  const isActive = isFetching || isPlaying

  const stopOnClose = useEffectEvent(stop)
  useEffect(() => () => stopOnClose(), [])

  const toggle = useCallback(
    (pressedVoice: TTSVoice) => {
      if (pressedVoice === voice && isActive) {
        stop()
        // A stopped run stays pending until its audio arrives, so the hook still says it is fetching.
        setVoice(null)
        return
      }
      setVoice(pressedVoice)
      void play(getVoicePreviewSample(pressedVoice), ttsConfig, {
        forcedVoice: pressedVoice,
        // Pressing the error toast closes the list, so nothing could show or stop the replay.
        readAgainOnSwitch: false,
      }).catch(() => {})
    },
    [isActive, play, stop, ttsConfig, voice],
  )

  const status = isPlaying ? "playing" : isFetching ? "loading" : error ? "failed" : "idle"
  const preview = useMemo(() => ({ voice, status, toggle }) as const, [status, toggle, voice])

  return <VoicePreviewContext value={preview}>{children}</VoicePreviewContext>
}

const PREVIEW_LABEL_KEYS = {
  idle: "options.tts.voice.preview",
  loading: "options.tts.voice.stopPreview",
  playing: "options.tts.voice.stopPreview",
  failed: "options.tts.voice.previewFailed",
} as const satisfies Record<PreviewStatus, I18nKey>

const PREVIEW_ICONS: Record<PreviewStatus, ReactNode> = {
  idle: <IconPlayerPlayFilled />,
  loading: <IconLoader2 className="animate-spin" />,
  playing: <IconPlayerStopFilled />,
  // On its lines, and important: a highlighted row recolours every descendant.
  failed: <IconAlertCircle className="*:text-destructive!" />,
}

// One class and a plain button: the list renders over 600 of them each time it opens.
const PREVIEW_BUTTON_CLASS = cn(
  buttonVariants({ variant: "ghost-secondary", size: "icon-sm" }),
  // The highlighted row is already the variant's hover colour.
  "hover:bg-background dark:hover:bg-background",
)

/** Whether `target` is a preview button or inside one. */
export function isVoicePreviewButton(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-voice-preview]") !== null
}

/**
 * Plays the voice of the row it sits in. The list keeps focus in its search box and clicks the
 * highlighted row on Enter, so nothing pressed here may reach the row. Tab goes from the search
 * box to the highlighted row's button.
 */
export function VoicePreviewButton({
  voice,
  highlighted,
}: {
  voice: TTSVoice
  highlighted: boolean
}) {
  const preview = use(VoicePreviewContext)
  const buttonRef = useRef<HTMLButtonElement>(null)

  // Arrow keys on a focused button move the highlight; focus goes with it to the next voice.
  useEffect(() => {
    if (highlighted && isVoicePreviewButton(document.activeElement)) {
      buttonRef.current?.focus({ preventScroll: true })
    }
  }, [highlighted])

  if (!preview) throw new Error("VoicePreviewButton needs a VoicePreviewProvider")

  const status = preview.voice === voice ? preview.status : "idle"
  const label = i18n.t(PREVIEW_LABEL_KEYS[status], [voice])

  return (
    <button
      ref={buttonRef}
      data-voice-preview=""
      type="button"
      className={PREVIEW_BUTTON_CLASS}
      tabIndex={highlighted ? 0 : -1}
      aria-label={label}
      aria-busy={status === "loading"}
      title={label}
      onClick={(event) => {
        event.stopPropagation()
        preview.toggle(voice)
      }}
      // A press that began elsewhere and ends on a row selects it.
      onMouseUp={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.stopPropagation()
      }}
      // The popup sends focus that lands in its list back to the search box.
      onFocus={(event) => event.stopPropagation()}
    >
      {PREVIEW_ICONS[status]}
    </button>
  )
}
