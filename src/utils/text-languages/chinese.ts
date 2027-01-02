import type { LanguageTag } from "@read-frog/definitions"

// Written Cantonese has characters of its own: 嘅 (of), 咗 (done), 喺 (at), 唔 (not), 冇 (has not),
// 啲 (some), 嚟 (come), 佢 (they), 哋 (plural), 乜 and 咩 (what), 嘢 (thing), 咁 and 噉 (so),
// 嗰 (that), 啱 (right), 攞 (take), 瞓 (sleep), 諗 (think), 睇 (look), 搵 (find), and particles.
const CANTONESE = new Set("嘅咗喺唔冇啲嚟佢哋乜嘢咁噉嗰咩啱攞瞓諗睇搵㗎喎啩")

/** Cantonese shows one of its characters at least once in this many. */
const CANTONESE_EVERY = 25

/** With more Chinese characters than this, Japanese has kana among them. */
const MAX_LENGTH_OF_JAPANESE_WITHOUT_KANA = 11

interface CharacterSets {
  /** Characters of Simplified Chinese that Traditional does not have. */
  simplified: Set<string>
  /** And the other way round. */
  traditional: Set<string>
  japanese: Set<string>
}

/** Every Chinese character of a legacy double-byte encoding, by the browser's own decoder. */
function decodeCharacterSet(
  encoding: string,
  [firstRow, lastRow]: [number, number],
  columns: [from: number, to: number][],
): Set<string> {
  const decoder = new TextDecoder(encoding)
  const characters = new Set<string>()
  for (let row = firstRow; row <= lastRow; row++) {
    const bytes: number[] = []
    for (const [from, to] of columns) {
      for (let column = from; column <= to; column++) bytes.push(row, column)
    }
    for (const character of decoder.decode(new Uint8Array(bytes))) {
      if (/\p{Script=Han}/u.test(character)) characters.add(character)
    }
  }
  return characters
}

let characterSets: CharacterSets | undefined

function getCharacterSets(): CharacterSets {
  if (characterSets) return characterSets
  // The rows of GB 2312: gb18030 as a whole has the Traditional characters too.
  const gb2312 = decodeCharacterSet("gb18030", [0xb0, 0xf7], [[0xa1, 0xfe]])
  const big5 = decodeCharacterSet(
    "big5",
    [0xa4, 0xf9],
    [
      [0x40, 0x7e],
      [0xa1, 0xfe],
    ],
  )
  characterSets = {
    simplified: new Set([...gb2312].filter((character) => !big5.has(character))),
    traditional: new Set([...big5].filter((character) => !gb2312.has(character))),
    // From the first row, where 々 and 〇 are.
    japanese: decodeCharacterSet("euc-jp", [0xa1, 0xfc], [[0xa1, 0xfe]]),
  }
  return characterSets
}

export interface CjkReading {
  /**
   * True for a text with kana, unless as many of its characters are not used in Japanese:
   * 去喝奈雪の茶吧 is Chinese.
   */
  isJapanese: boolean
  /** Otherwise, every Chinese it can be read as. 其他 is the same in Simplified and Traditional. */
  chinese: LanguageTag[]
  /** And whether it is short enough to be a Japanese label without kana (東京都). */
  mayBeJapanese: boolean
}

/** Tells Japanese and the kinds of Chinese apart by the characters each one uses. */
export function readCjk(text: string, kana: number): CjkReading {
  const sets = getCharacterSets()
  let length = 0
  let simplified = 0
  let traditional = 0
  let cantonese = 0
  let notJapanese = 0
  for (const character of text) {
    if (!/\p{Script=Han}/u.test(character)) continue
    length += 1
    if (sets.simplified.has(character)) simplified += 1
    else if (sets.traditional.has(character)) traditional += 1
    if (!sets.japanese.has(character)) notJapanese += 1
    if (CANTONESE.has(character)) cantonese += 1
  }

  if (kana > notJapanese) return { isJapanese: true, chinese: [], mayBeJapanese: false }
  if (cantonese > 0 && cantonese * CANTONESE_EVERY >= length) {
    return { isJapanese: false, chinese: ["yue"], mayBeJapanese: false }
  }

  const chinese: LanguageTag[] = []
  if (simplified >= traditional) chinese.push("zh-Hans")
  if (traditional >= simplified) chinese.push("zh-Hant")
  // Cantonese is written in Traditional characters, and may not show one of its own in a short text.
  if (length < CANTONESE_EVERY && traditional >= simplified) chinese.push("yue")
  return {
    isJapanese: false,
    chinese,
    mayBeJapanese: length <= MAX_LENGTH_OF_JAPANESE_WITHOUT_KANA,
  }
}
