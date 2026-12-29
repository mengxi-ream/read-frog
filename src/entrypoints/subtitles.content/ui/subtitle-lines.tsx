import type { LanguageTag } from "@read-frog/definitions"
import type { CSSProperties } from "react"
import type { SubtitleTextStyle } from "@/types/config/subtitles"
import { useAtomValue } from "jotai"
import { useEffect, useRef } from "react"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { SUBTITLE_FONT_FAMILIES } from "@/utils/constants/subtitles"
import { getLanguageDirectionAndLang } from "@/utils/content/language-direction"
import { cn } from "@/utils/styles/utils"
import { isTranslationPending } from "@/utils/subtitles/display-rules"
import { displaySubtitleAtom } from "../atoms"
import { SubtitleWordTokens } from "../learning/subtitle-word-tokens"
import { SubtitlePendingLabel } from "./subtitle-pending-label"

interface SubtitleLineProps {
  content?: string
  className?: string
}

/**
 * The picked style, as custom properties rather than the properties themselves. `subtitle-lines.css`
 * turns them into real declarations; going through a variable is what lets custom CSS override a
 * colour or size without `!important`, since an inline `color` would outrank every stylesheet rule.
 */
export function getTextStyleVars(textStyle: SubtitleTextStyle): CSSProperties {
  return {
    "--rf-subtitle-font-family":
      SUBTITLE_FONT_FAMILIES[textStyle.fontFamily] || SUBTITLE_FONT_FAMILIES.system,
    "--rf-subtitle-font-size": `${textStyle.fontScale / 100}em`,
    "--rf-subtitle-color": textStyle.color,
    "--rf-subtitle-font-weight": String(textStyle.fontWeight),
  } as CSSProperties
}

export function MainSubtitle({ content, className }: SubtitleLineProps) {
  const { style } = useAtomValue(configFieldsAtomMap.videoSubtitles)

  return (
    <div
      className={cn("subtitles-main text-xl leading-tight whitespace-pre-line", className)}
      style={getTextStyleVars(style.main)}
    >
      {content ?? <SubtitleWordTokens />}
    </div>
  )
}

interface TranslationSubtitleProps extends SubtitleLineProps {
  /** The language `content` is in, when that isn't the target language, as in a sample. */
  contentLanguage?: LanguageTag
}

export function TranslationSubtitle({
  content,
  contentLanguage,
  className,
}: TranslationSubtitleProps) {
  const subtitle = useAtomValue(displaySubtitleAtom)
  const { style } = useAtomValue(configFieldsAtomMap.videoSubtitles)
  const language = useAtomValue(configFieldsAtomMap.language)
  // A forming tail's dimmed translation; shown even when the settled translation is still empty.
  const tentative = content === undefined ? (subtitle?.tentativeTranslation ?? "") : ""
  const pending = content === undefined && !tentative && isTranslationPending(subtitle)
  const text = content ?? subtitle?.translation ?? ""
  const { dir, lang } = getLanguageDirectionAndLang(contentLanguage ?? language.targetCode)
  const textStyleVars = getTextStyleVars(style.translation)
  const lastFrameRef = useRef<{ start?: number; pending: boolean }>({
    start: undefined,
    pending: false,
  })
  const justResolved =
    // oxlint-disable-next-line react/refs -- compares this frame against the last one to fire the fade exactly once; state here would cost the extra render the trick avoids
    !pending &&
    !!text &&
    lastFrameRef.current.pending &&
    // oxlint-disable-next-line react/refs -- compares this frame against the last one to fire the fade exactly once
    lastFrameRef.current.start === subtitle?.start

  useEffect(() => {
    lastFrameRef.current = { start: subtitle?.start, pending }
  })

  // The two branches are keyed apart so the resolved line mounts fresh. Reusing the placeholder's
  // node would run the blur's filter transition from sharp, showing the translation for a moment.
  if (pending) {
    return (
      <div
        key="pending"
        className={cn(
          "subtitles-translation flex min-h-[1.25em] items-center justify-center leading-tight",
          className,
        )}
        // The pending label deliberately does not take the picked weight: it is a placeholder, not
        // the translation, and inherits whatever the box uses.
        style={{ ...textStyleVars, "--rf-subtitle-font-weight": undefined } as CSSProperties}
        dir={dir}
        lang={lang}
        data-pending="true"
        aria-busy="true"
      >
        <SubtitlePendingLabel key={subtitle?.start} />
      </div>
    )
  }

  return (
    <div
      key="translation"
      className={cn(
        "subtitles-translation text-xl leading-tight whitespace-pre-line",
        // oxlint-disable-next-line react/refs -- compares this frame against the last one to fire the fade exactly once
        justResolved && "animate-subtitle-fade-in",
        // In em so it hides the text equally at every subtitle size. `[&:hover]` rather than
        // `hover:`, which Tailwind puts behind `@media (hover: hover)`: a tap must reveal it too.
        style.blurTranslation && "blur-[0.25em] transition-[filter] [&:hover]:blur-none",
        className,
      )}
      style={textStyleVars}
      dir={dir}
      lang={lang}
    >
      {text}
      {tentative && (
        // The still-forming tail. The class stays for custom CSS to target; it no longer
        // dims by default (the live-caption overlay now shows forming text as plain text).
        <span className="rf-tentative-translation">
          {text ? "\n" : ""}
          {tentative}
        </span>
      )}
    </div>
  )
}
