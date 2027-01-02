import type { LanguageTag } from "@read-frog/definitions"
import type { Pause } from "./language-profile"
import type { NamedPart } from "./readability"
import type { TextPart } from "./text-parts"
import { createWorkPacer, pauseIfBudgetSpent } from "@/utils/scheduler"
import { readDeclaredLanguage } from "./language-list"
import { MAX_CHARACTERS_READ, profileLanguages } from "./language-profile"
import { canRead, nameParts } from "./readability"
import { cutIntoParts } from "./text-parts"

/** Captions spread evenly over a long track, enough to name it. */
function takeSample(captions: readonly string[]): string[] {
  const length = captions.reduce((total, caption) => total + caption.length, 0)
  const step = Math.max(1, Math.ceil(length / MAX_CHARACTERS_READ))
  return captions.filter((_, index) => index % step === 0)
}

/**
 * Whether somebody who reads `readers` can read a caption track. One answer for the whole track:
 * a single caption is often too short to tell, and a translation that comes and goes from one
 * caption to the next is worse than either.
 *
 * `label` is the language the site gives the track, empty when it gives none. `captions` come with
 * their line breaks, where a bilingual caption goes from one language to the other.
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
  const context = { profile, readers, trustsSurroundings: true }
  for (const lines of captionLines) {
    named.push(lines.flatMap((parts) => nameParts(parts, context)))
    await pause()
  }
  return canRead(named, readers)
}
