import type { PromptPartChars } from "./prompt-parts"
import {
  getTokenCellText,
  INPUT,
  SUBTITLES_SEGMENTATION_PROMPT,
  SUBTITLES_SEGMENTATION_SYSTEM_PROMPT,
} from "../constants/prompt"
import { replacePromptTokens } from "./prompt-parts"

export interface SubtitlesSegmentationPromptResult {
  systemPrompt: string
  prompt: string
  diagnostics: PromptPartChars
}

export function getSubtitlesSegmentationPrompt(
  captions: string,
): SubtitlesSegmentationPromptResult {
  const { text, contextChars, contentChars } = replacePromptTokens(SUBTITLES_SEGMENTATION_PROMPT, [
    { token: getTokenCellText(INPUT), value: captions, part: "content" },
  ])
  return {
    systemPrompt: SUBTITLES_SEGMENTATION_SYSTEM_PROMPT,
    prompt: text,
    diagnostics: { contextChars, contentChars },
  }
}
