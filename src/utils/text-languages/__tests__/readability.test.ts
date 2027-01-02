import type { LanguageTag } from "@read-frog/definitions"
import type { LanguageProfile } from "../language-profile"
import { describe, expect, it } from "vitest"
import { readDeclaredLanguage } from "../language-list"
import { getMainLanguages, profileLanguages } from "../language-profile"
import { canRead, nameParts } from "../readability"
import { cutIntoParts } from "../text-parts"

const ENGLISH = [
  "Coffee is a beverage brewed from roasted, ground coffee beans.",
  "It has a stimulating effect on people, mostly because of the caffeine in it.",
  "The two most commonly grown beans come from two species of the plant.",
  "Once ripe, the berries are picked, processed and dried before they are roasted.",
]
const SPANISH = [
  "El café es una bebida que se obtiene de los granos tostados y molidos.",
  "Tiene un efecto estimulante en las personas, sobre todo por la cafeína que contiene.",
  "Las dos especies más cultivadas de esta planta crecen en países cálidos.",
  "Una vez maduros, los frutos se recogen, se procesan y se secan antes de tostarlos.",
]
const FRENCH = [
  "Le café est une boisson préparée à partir de grains torréfiés et moulus.",
  "Il a un effet stimulant sur les gens, surtout à cause de la caféine qu'il contient.",
  "Les deux espèces les plus cultivées de cette plante poussent dans des pays chauds.",
  "Une fois mûrs, les fruits sont cueillis, traités et séchés avant d'être torréfiés.",
]
const PORTUGUESE = [
  "O café é uma bebida preparada a partir de grãos torrados e moídos da planta.",
  "Tem um efeito estimulante nas pessoas, sobretudo por causa da cafeína que contém.",
  "As duas espécies mais cultivadas desta planta crescem em países quentes do mundo.",
]
const SIMPLIFIED = [
  "咖啡是用经过烘焙的咖啡豆制作出来的饮料，是世界上流行范围最为广泛的饮料之一。",
  "咖啡树原产于非洲，现在在许多热带国家种植，这里的人们每天都会喝。",
  "成熟的果实采摘之后，经过处理和干燥，再进行烘焙。",
]
const TRADITIONAL = [
  "咖啡是用經過烘焙的咖啡豆製作出來的飲料，是世界上流行範圍最為廣泛的飲料之一。",
  "咖啡樹原產於非洲，現在在許多熱帶國家種植，這裡的人們每天都會喝。",
]
const JAPANESE = [
  "コーヒーは、焙煎したコーヒー豆を挽いて淹れる飲み物です。",
  "人々を目覚めさせる効果があるのは、主に含まれているカフェインのためです。",
]
const JAPANESE_WITHOUT_KANA = [
  "北海道青森県岩手県宮城県秋田県山形県福島県茨城県栃木県群馬県埼玉県千葉県",
  "東京都神奈川県新潟県富山県石川県福井県山梨県長野県岐阜県静岡県愛知県三重県",
]
const JAPANESE_TITLES = ["ゆるキャンプの旅人たち", "うちの猫はしゃべらない", "となりの席のふたり"]
const CHINESE_TITLES = ["指尖相觸，戀戀不捨", "惡魔的破壞", "歡迎來到學校的圖書館", "無名記憶"]
const CANTONESE = ["你食咗飯未呀？我哋去睇戲啦。", "佢哋話今日唔使返學。"]
// franc has data for Central Kurdish in Latin letters only.
const KURDISH = [
  "قاوە خواردنەوەیەکە لە دەنکی قاوەی برژاو دروست دەکرێت.",
  "زۆر کەس بەیانیان قاوە دەخۆنەوە چونکە وریایان دەکاتەوە.",
  "درەختی قاوە لە وڵاتە گەرمەکان دەڕوێت و ساڵی جارێک بەر دەگرێت.",
]
const MAORI = [
  "Ko te kawhe he inu ka mahia mai i nga pini kawhe kua tunua.",
  "He nui nga whenua e whakatipu ana i tenei rakau i roto i te ao.",
]

const noPause = async () => {}

function profile(pieces: string[], label?: string): Promise<LanguageProfile> {
  return profileLanguages(pieces.map(cutIntoParts), readDeclaredLanguage(label), noPause)
}

/** The languages found, each with its share in percent. */
async function getShares(pieces: string[], label?: string) {
  const { shares } = await profile(pieces, label)
  return Object.fromEntries([...shares].map(([tag, share]) => [tag, Math.round(share * 100)]))
}

describe("profileLanguages", () => {
  it.each([
    ["English", ENGLISH, "en"],
    ["Spanish", SPANISH, "es"],
    ["Simplified Chinese", SIMPLIFIED, "zh-Hans"],
    ["Traditional Chinese", TRADITIONAL, "zh-Hant"],
  ])("finds %s, whatever the label says", async (_, pieces, language) => {
    for (const label of [undefined, "en", "fr", "ja"]) {
      expect(await getShares(pieces, label)).toEqual({ [language]: 100 })
    }
  })

  it("finds two languages in different letters", async () => {
    const shares = await getShares([...SIMPLIFIED, ...ENGLISH])
    expect(Object.keys(shares).sort()).toEqual(["en", "zh-Hans"])
  })

  it("finds two languages in the same letters that take turns piece by piece", async () => {
    const pieces = SPANISH.flatMap((line, index) => [line, ENGLISH[index]!])
    const shares = await getShares(pieces)
    expect(Object.keys(shares).sort()).toEqual(["en", "es"])
    expect(shares.en).toBeGreaterThan(35)
    expect(shares.es).toBeGreaterThan(35)
  })

  // Not every piece is put to franc on its own. The sample must not miss one of the languages.
  it.each([
    ["take turns paragraph by paragraph", 1, (index: number) => index % 2 === 0],
    ["have a few long paragraphs", 4, (index: number) => index > 0 && index < 4],
  ])("finds two languages in the same letters that %s", async (_, times, isFrench) => {
    const pieces = [...Array(12).keys()].map((index) =>
      (isFrench(index) ? FRENCH : ENGLISH).join(" ").concat(" ").repeat(times),
    )
    expect(Object.keys(await getShares(pieces)).sort()).toEqual(["en", "fr"])
  })

  it("counts text without kana with the rest of a Japanese page", async () => {
    expect(await getShares([...JAPANESE, ...JAPANESE_WITHOUT_KANA])).toEqual({ ja: 100 })
    // Nothing else on the page: then the label says it.
    expect(await getShares(JAPANESE_WITHOUT_KANA, "ja")).toEqual({ ja: 100 })
    expect(await getShares(JAPANESE_WITHOUT_KANA, "zh-TW")).toEqual({ "zh-Hant": 100 })
  })

  it("does not count it as Chinese for a site whose buttons are in Chinese", async () => {
    const pieces = [...JAPANESE, ...JAPANESE, ...JAPANESE_WITHOUT_KANA]
    expect(await getShares(pieces, "zh-CN")).toEqual({ ja: 100 })
  })

  it("leaves out a language that is only a stray line", async () => {
    const shares = await getShares([...ENGLISH, ...ENGLISH, ...ENGLISH, "只有这一行中文"])
    expect(Object.keys(shares)).toEqual(["en"])
  })

  it("believes the label where the text can't speak against it", async () => {
    // Too short for franc, and a language franc has no data for.
    expect(await getShares(["Bonne journée"], "fr")).toEqual({ fr: 100 })
    expect(await getShares(MAORI, "mi")).toEqual({ mi: 100 })
    expect(await getShares(KURDISH, "ckb")).toEqual({ ckb: 100 })
    expect(await getShares([], "de")).toEqual({ de: 100 })
    expect(await getShares(["Loading"])).toEqual({})
  })

  it("does not believe the label of a site that names the language of its buttons", async () => {
    // Nothing can be compared with Icelandic, but English is plain to see.
    expect(await getShares(ENGLISH, "is")).toEqual({ en: 100 })
  })
})

describe("getMainLanguages", () => {
  it("names both entries of Portuguese until the page names its own", async () => {
    expect(getMainLanguages(await profile(PORTUGUESE, "pt"))).toEqual(["pt-BR", "pt-PT"])
    expect(getMainLanguages(await profile(PORTUGUESE, "pt-PT"))).toEqual(["pt-PT"])
  })
})

describe("canRead", () => {
  const canReadParagraph = (text: string, readers: LanguageTag[], page: LanguageProfile) => {
    const surroundings = page.hasEnoughText ? "decide" : "suggest"
    const context = { profile: page, readers, surroundings } as const
    return canRead([nameParts(cutIntoParts(text), context)], readers)
  }

  it.each([
    ["设置", ["zh-Hans"], true],
    ["設定", ["zh-Hans"], false],
    ["其他", ["zh-Hans"], true],
    ["其他", ["zh-Hant"], true],
    [ENGLISH[1], ["zh-Hans"], false],
    [ENGLISH[1], ["zh-Hans", "en"], true],
    // Both languages in full, one quoted in the other, and a name.
    [`${SIMPLIFIED[1]} ${ENGLISH[1]}`, ["zh-Hans"], true],
    [`${SIMPLIFIED[1]} ${ENGLISH[1]}`, ["en"], true],
    [`她引用了一句话：${ENGLISH[1]}`, ["zh-Hans"], false],
    ["用 Photoshop 修图的方法", ["en"], false],
    ["《The Legend of Zelda》新作评测", ["en"], false],
  ] as [string, LanguageTag[], boolean][])(
    "%s, read by %s on a Chinese page",
    async (text, readers, expected) => {
      expect(canReadParagraph(text, readers, await profile(SIMPLIFIED))).toBe(expected)
    },
  )

  it("names a short line by the text around it", async () => {
    const line = "Plus d'informations"
    expect(canReadParagraph(line, ["fr"], await profile(FRENCH))).toBe(true)
    expect(canReadParagraph(line, ["en"], await profile(FRENCH))).toBe(false)
  })

  it("doubts the text around a short line where that is too little to show a second language", async () => {
    const post = "Nobody told me the coffee here was this good"
    const label = "Configuración y privacidad"
    const menu = await profile(SPANISH)
    expect(canReadParagraph(post, ["es"], menu)).toBe(false)
    expect(canReadParagraph(label, ["es"], menu)).toBe(true)

    const longPage = await profile(Array.from({ length: 8 }, () => SPANISH).flat())
    expect(canReadParagraph(post, ["es"], longPage)).toBe(true)
  })

  it("goes by the words of a short line alone where the text around it is ignored", async () => {
    const readers: LanguageTag[] = ["es"]
    const page = await profile(Array.from({ length: 8 }, () => SPANISH).flat())
    const context = { profile: page, readers, surroundings: "ignored" } as const
    const canReadLine = (text: string) => canRead([nameParts(cutIntoParts(text), context)], readers)
    expect(canReadLine("Nobody told me the coffee here was this good")).toBe(false)
    expect(canReadLine("Nadie me dijo que el café de aquí era tan bueno")).toBe(true)
  })

  it("reads a label without kana on a Japanese page as Japanese", async () => {
    const page = await profile([...JAPANESE, ...JAPANESE_WITHOUT_KANA])
    expect(canReadParagraph("会社概要", ["zh-Hans", "zh-Hant"], page)).toBe(false)
    expect(canReadParagraph("会社概要", ["ja"], page)).toBe(true)
  })

  it.each(["zh-TW", "ja"])(
    "tells Chinese titles from the Japanese ones beside them on a page labelled %s",
    async (label) => {
      const page = await profile([...JAPANESE_TITLES, ...CHINESE_TITLES], label)
      for (const title of CHINESE_TITLES.slice(0, 3)) {
        expect(canReadParagraph(title, ["zh-Hant"], page)).toBe(true)
        expect(canReadParagraph(title, ["ja"], page)).toBe(false)
      }
    },
  )

  it("takes a short Chinese text for Cantonese only where there is Cantonese around it", async () => {
    expect(canReadParagraph("今日天氣好好", ["yue"], await profile(CANTONESE))).toBe(true)
    expect(canReadParagraph("今天天氣很好", ["yue"], await profile(TRADITIONAL))).toBe(false)
  })

  it("believes a lone line to be in a language the person reads, unless it speaks against it", async () => {
    const page = await profile(SIMPLIFIED)
    expect(canReadParagraph("Read the full story about coffee", ["en"], page)).toBe(true)
    expect(canReadParagraph("Una vez maduros, los frutos se recogen", ["en"], page)).toBe(false)
  })

  it("goes by the regional entry the page names", async () => {
    const [text] = PORTUGUESE
    expect(canReadParagraph(text!, ["pt-PT"], await profile(PORTUGUESE, "pt"))).toBe(true)
    expect(canReadParagraph(text!, ["pt-PT"], await profile(PORTUGUESE, "pt-BR"))).toBe(false)
  })

  it("does not take a text that changes language halfway for a bilingual one", async () => {
    const pieces = [...SIMPLIFIED, ...ENGLISH]
    const page = await profile(pieces)
    const readers: LanguageTag[] = ["zh-Hans"]
    const context = { profile: page, readers, surroundings: "decide" } as const
    const named = pieces.map((piece) => nameParts(cutIntoParts(piece), context))
    expect(canRead(named, readers)).toBe(false)

    const bilingual = SIMPLIFIED.map((piece, index) =>
      nameParts(cutIntoParts(`${piece}\n${ENGLISH[index]}`), context),
    )
    expect(canRead(bilingual, readers)).toBe(true)
  })
})
