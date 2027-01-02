import type { LanguageTag } from "@read-frog/definitions"
import { getReadableEntries, readDeclaredLanguage } from "@/utils/text-languages/language-list"

/** The language the reader wants a video's own subtitles in, before the track a fetcher takes. */
export interface WantedLanguage {
  tag: LanguageTag
  /** Whether captions are in it, by their words and the name the site gives their language. */
  isLanguageOf: (captions: string[], label: string) => Promise<boolean>
}

/**
 * Null while the reader wants none. The subtitles feature passes it in: Chat reads the captions in
 * the language spoken, in a script that is not to carry what tells a language by its words.
 */
export type GetWantedLanguage = () => Promise<WantedLanguage | null>

interface TrackNaming<Track> {
  /** The name the site gives the track's language. */
  getLabel: (track: Track) => string
  /** For a site whose tracks can share a label. */
  getId?: (track: Track) => string
  /** Whether the reader picked the track in the player. */
  isPicked?: (track: Track) => boolean
}

const CHINESE: readonly LanguageTag[] = ["zh-Hans", "zh-Hant", "yue"]

/** `zh` does not say which Chinese it is; the words have to. */
function isOpen(label: string): boolean {
  return label.toLowerCase() === "zh"
}

/** How well a label fits a language, 0 for not at all. */
function rateLabel(label: string, tag: LanguageTag): number {
  if (isOpen(label)) return CHINESE.includes(tag) ? 1 : 0
  const declared = readDeclaredLanguage(label)
  if (!declared) return 0
  if (!getReadableEntries(declared.language, declared.regionalEntry).includes(tag)) return 0
  return declared.regionalEntry === tag ? 3 : 2
}

/** Picks a video's own track in the wanted language. One is for one video. */
export class WantedTracks {
  private wanted: WantedLanguage | null = null
  /** The track picked last, when its label leaves the language open. */
  private openPick: string | null = null
  /** The tracks with such a label that turned out to be in the other Chinese. */
  private readonly misfits = new Set<string>()

  constructor(private readonly getWantedLanguage?: GetWantedLanguage) {}

  get language(): LanguageTag | null {
    return this.wanted?.tag ?? null
  }

  /** Before every pick, as the reader can change what they want at any time. */
  async update(): Promise<void> {
    this.wanted = (await this.getWantedLanguage?.()) ?? null
  }

  /**
   * Of the tracks a person made, the one in the wanted language; null when there is none, or none
   * is wanted. Two can be in it, as `zh-TW` and `zh-HK` are: the one picked in the player comes
   * first, then the one named best.
   */
  pick<Track>(
    tracks: readonly Track[],
    { getLabel, getId = getLabel, isPicked = () => false }: TrackNaming<Track>,
  ): Track | null {
    const tag = this.language
    if (!tag) return null
    const [best] = tracks
      .map((track) => {
        const rating = rateLabel(getLabel(track), tag)
        return { track, rating: rating > 1 && isPicked(track) ? 4 : rating }
      })
      .filter(({ track, rating }) => rating > 0 && !this.misfits.has(this.toKey(getId(track))))
      .sort((a, b) => b.rating - a.rating)
    const track = best?.track ?? null
    this.openPick = track && isOpen(getLabel(track)) ? this.toKey(getId(track)) : null
    return track
  }

  /**
   * Whether the track picked is in the wanted language after all, once its captions are loaded. If
   * not it is never picked again, and the fetcher is to pick another.
   */
  async isFit(label: string, getCaptions: () => string[], id = label): Promise<boolean> {
    const key = this.toKey(id)
    if (!this.wanted || this.openPick !== key) return true
    if (await this.wanted.isLanguageOf(getCaptions(), label)) return true
    this.misfits.add(key)
    return false
  }

  private toKey(id: string): string {
    return `${this.language} ${id}`
  }
}
