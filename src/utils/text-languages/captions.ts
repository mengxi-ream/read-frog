import type { LanguageTag } from "@read-frog/definitions"
import type { Pause } from "./language-profile"
import type { NamedPart } from "./readability"
import type { TextPart } from "./text-parts"
import { createWorkPacer, pauseIfBudgetSpent } from "@/utils/scheduler"
import { readDeclaredLanguage } from "./language-list"
import { profileLanguages, takeSample } from "./language-profile"
import { canRead, nameParts } from "./readability"
import { cutIntoParts } from "./text-parts"

/**
 * Whether somebody who reads `readers` can read a caption track. One answer for the whole track:
 * a single caption is often too short to tell, and a translation that comes and goes from one
 * caption to the next is worse than either.
 *
 * `label` is the language the site gives the track, empty when it gives none. `captions` keep the
 * line breaks they have by then: a bilingual caption goes from one language to the other there.
 */
export async function canReadCaptions(
  captions: readonly string[],
  label: string,
  readers: readonly LanguageTag[],
): Promise<boolean> {
  const pacer = createWorkPacer()
  const pause: Pause = () => pauseIfBudgetSpent(pacer)

  const captionLines: TextPart[][][] = []
  for (const caption of takeSample(captions)) {
    captionLines.push(caption.split("\n").map(cutIntoParts))
    await pause()
  }
  const profile = await profileLanguages(captionLines.flat(), readDeclaredLanguage(label), pause)

  const named: NamedPart[][] = []
  // Short or not, a track has nothing like an app's menu, in another language than the rest.
  const context = { profile, readers, surroundings: "decide" } as const
  for (const lines of captionLines) {
    named.push(lines.flatMap((parts) => nameParts(parts, context)))
    await pause()
  }
  return canRead(named, readers)
}
