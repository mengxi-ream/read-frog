import type { WritingSystem } from "./language-list"
import { getWritingSystems } from "./language-list"

/** The text of one writing system in a piece of text. */
export interface TextPart {
  system: WritingSystem
  text: string
  /** Its length in letters. See `CJK_CHARACTER_WEIGHT`. */
  weight: number
  words: number
  kana: number
}

/**
 * A Chinese character, a kana or a Hangul syllable says about as much as this many letters, as
 * measured on talks translated into 40 languages.
 */
const CJK_CHARACTER_WEIGHT = 2.5

/** Fewer words than this in another script are a name or a term, not a second language. */
export const MIN_WORDS_OF_A_LANGUAGE = 3

/**
 * Longer names have capitals, except for their short words (The Legend of Zelda). A row of more
 * words than this is something to read, like the title of an article.
 */
const MAX_WORDS_OF_A_NAME = 8
const CAPITAL = /\p{Lu}/u
const WORD_WITHOUT_CAPITAL = /(?<!\p{L})\p{Ll}{4,}(?!\p{L})/u

// Text in no language: addresses, and names made for machines (`a.b.c`, `camelCase`, `snake_case`).
// Latin letters only, with the marks of phonetic spelling (/ˈlæŋ.ɡwɪdʒ.ɪz/): Chinese is often
// written against an address with no space between.
const NOT_LANGUAGE =
  /https?:\/\/[!-~]+|\bwww\.[!-~]+|(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<![\p{Script=Latin}\p{Lm}\p{N}])[\p{Script=Latin}\p{Lm}\p{N}]+(?:[._/\\][\p{Script=Latin}\p{Lm}\p{N}]+){2,}|\b[a-z]+(?:[A-Z][a-z]+)+\b|\b[A-Za-z0-9]*_\w*/gu

// Ends a run in another script: in "Nginx、MySQL、Redis" the three names are three runs, no phrase.
const CJK_PUNCTUATION = /[\u3000-\u303F\uFF00-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65\u30FB]/u

// Accents, vowel signs and the like: they belong to the letter before them.
const MARK = /\p{M}/u

const UNSPACED_SYSTEMS = new Set<WritingSystem>(["CJK", "Thai", "Laoo", "Khmr", "Mymr"])

const KANA = "Kana"
let scriptPatterns: [script: string, pattern: RegExp][] | undefined
const scriptByCharacter = new Map<string, string | null>()

/** The script of a letter that a listed language is written in; null for anything else. */
function getScript(character: string): string | null {
  let script = scriptByCharacter.get(character)
  if (script === undefined) {
    scriptPatterns ??= [
      ["CJK", /(?=\p{L}|\p{Nl})\p{Script=Han}/u],
      [KANA, /(?=\p{L})[\p{Script=Hiragana}\p{Script=Katakana}]/u],
      ...getWritingSystems()
        .filter((system) => system !== "CJK")
        .map((system): [string, RegExp] => [
          system,
          new RegExp(`(?=\\p{L})\\p{Script=${system}}`, "u"),
        ]),
    ]
    script = scriptPatterns.find(([, pattern]) => pattern.test(character))?.[0] ?? null
    scriptByCharacter.set(character, script)
  }
  return script
}

/** Stretches of letters of one writing system, with what stands between those letters. */
function cutIntoRuns(text: string): TextPart[] {
  const runs: TextPart[] = []
  let run: TextPart | undefined
  let sinceLastLetter = ""
  let isInsideWord = false

  for (const character of text.replace(NOT_LANGUAGE, " ")) {
    const script = getScript(character)
    if (script === null) {
      if (run && MARK.test(character)) {
        run.text += character
        run.weight += 1
        continue
      }
      sinceLastLetter += character
      isInsideWord = false
      if (run && run.system !== "CJK" && CJK_PUNCTUATION.test(character)) run = undefined
      continue
    }

    const system = script === KANA ? "CJK" : script
    if (run?.system !== system) {
      run = { system, text: "", weight: 0, words: 0, kana: 0 }
      runs.push(run)
      isInsideWord = false
    } else {
      run.text += sinceLastLetter
    }
    sinceLastLetter = ""
    run.text += character
    run.weight += system === "CJK" || system === "Hang" ? CJK_CHARACTER_WEIGHT : 1
    // Where words are not spaced, every character counts as one.
    if (!isInsideWord || UNSPACED_SYSTEMS.has(system)) run.words += 1
    if (script === KANA) run.kana += 1
    isInsideWord = true
  }
  return runs
}

function isLongName({ text, words }: TextPart): boolean {
  return (
    words >= MIN_WORDS_OF_A_LANGUAGE &&
    words <= MAX_WORDS_OF_A_NAME &&
    CAPITAL.test(text) &&
    !WORD_WITHOUT_CAPITAL.test(text)
  )
}

/**
 * The writing system the text is in: the one with the most text in runs of three words or more, or,
 * when no run is that long, the one with the most words ("发布：《HelloGitHub》第129期" is Chinese).
 * Long names count only when there is nothing else.
 */
function findOwnSystem(runs: TextPart[]): WritingSystem | undefined {
  const withoutNames = runs.filter((run) => !isLongName(run))
  const candidates = withoutNames.length > 0 ? withoutNames : runs
  const phrases = candidates.filter((run) => run.words >= MIN_WORDS_OF_A_LANGUAGE)
  const sizes = new Map<WritingSystem, number>()
  for (const run of phrases.length > 0 ? phrases : candidates) {
    const size = phrases.length > 0 ? run.weight : run.words + run.weight / 1000
    sizes.set(run.system, (sizes.get(run.system) ?? 0) + size)
  }
  return [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0]
}

/**
 * Cuts a piece of text by writing system: one part for each, the largest first. Names in another
 * script are left out ("用 Photoshop 修图", "好 means good").
 */
export function cutIntoParts(text: string): TextPart[] {
  const runs = cutIntoRuns(text)
  const ownSystem = findOwnSystem(runs)
  const parts = new Map<WritingSystem, TextPart>()
  for (const run of runs) {
    const isTerm = run.words < MIN_WORDS_OF_A_LANGUAGE || isLongName(run)
    if (run.system !== ownSystem && isTerm) continue
    const part = parts.get(run.system)
    if (!part) {
      parts.set(run.system, { ...run })
      continue
    }
    part.text += ` ${run.text}`
    part.weight += run.weight
    part.words += run.words
    part.kana += run.kana
  }
  return [...parts.values()].sort((a, b) => b.weight - a.weight)
}
