import type { LanguageTag } from "@read-frog/definitions"
import { describe, expect, it } from "vitest"
import { canReadCaptions } from "../captions"

const SIMPLIFIED = [
  "喜欢对我来说非常重要。",
  "今天我们来看看这款新手机。",
  "它的屏幕比去年的更亮。",
  "电池也可以用上一整天。",
  "如果你经常拍照，这个镜头会让你惊喜。",
  "不过价格还是有点贵。",
]
const TRADITIONAL = [
  "喜歡對我來說非常重要。",
  "今天我們來看看這款新手機。",
  "它的螢幕比去年的更亮。",
  "電池也可以用上一整天。",
  "如果你經常拍照，這個鏡頭會讓你驚喜。",
  "不過價格還是有點貴。",
]
const ENGLISH = [
  "Likes are very important to me.",
  "Today we take a look at this new phone.",
  "Its screen is brighter than last year's.",
  "The battery lasts for a whole day.",
  "If you take a lot of photos, this lens will surprise you.",
  "It is still a little expensive, though.",
]
const SPANISH = [
  "Los me gusta son muy importantes para mí.",
  "Hoy echamos un vistazo a este nuevo teléfono.",
  "Su pantalla brilla más que la del año pasado.",
  "La batería dura un día entero.",
  "Si haces muchas fotos, esta lente te va a sorprender.",
  "Aunque todavía es un poco caro.",
]
const PORTUGUESE = [
  "Obrigado a todos por estarem aqui.",
  "Hoje vamos ver este telemóvel novo.",
  "O ecrã é mais brilhante do que o do ano passado.",
  "A bateria dura um dia inteiro.",
]
const CANTONESE = [
  "我諗最大吸引到我留低嘅係啲女同學。",
  "佢哋話今日唔使返學。",
  "我哋一齊去食飯啦。",
  "呢度嘅嘢真係好好食。",
]
const AUTOMATIC_ENGLISH = [
  "they haven't appeared on camera together",
  "since the last time we were all here",
  "and that was something like three years ago",
  "so you can imagine how we feel about it",
]
/** Each caption in two languages, one above the other. */
const inBoth = (first: string[], second: string[]) =>
  first.map((caption, index) => `${caption}\n${second[index]}`)
const repeat = (captions: string[], count: number) =>
  Array.from({ length: count }, (_, index) => captions[index % captions.length]!)

interface Case {
  name: string
  captions: string[]
  /** What the site calls the track; "" when it says nothing. */
  label: string
  target: LanguageTag
  list?: LanguageTag[]
}

function answer({ captions, label, target, list = [] }: Case) {
  return canReadCaptions(captions, label, [target, ...list])
}

describe("canReadCaptions", () => {
  it.each<Case>([
    { name: "the target language", captions: TRADITIONAL, label: "zh-TW", target: "zh-Hant" },
    {
      name: "a language on the list",
      captions: SIMPLIFIED,
      label: "zh-Hans",
      target: "zh-Hant",
      list: ["zh-Hans"],
    },
    {
      name: "automatic captions in a language on the list",
      captions: AUTOMATIC_ENGLISH,
      label: "en",
      target: "zh-Hans",
      list: ["en"],
    },
    {
      name: "Simplified on the list that the site calls only zh",
      captions: SIMPLIFIED,
      label: "zh",
      target: "zh-Hant",
      list: ["zh-Hans"],
    },
    {
      name: "the target language under the name of another",
      captions: TRADITIONAL,
      label: "en",
      target: "zh-Hant",
    },
    {
      name: "the target language without a name",
      captions: SIMPLIFIED,
      label: "",
      target: "zh-Hans",
    },
    {
      name: "either Portuguese where the site does not say which",
      captions: PORTUGUESE,
      label: "pt",
      target: "pt-BR",
    },
    {
      name: "the target language above another in each caption",
      captions: inBoth(SIMPLIFIED, ENGLISH),
      label: "zh-Hans",
      target: "zh-Hans",
    },
    {
      name: "a language on the list below another in each caption",
      captions: inBoth(SIMPLIFIED, ENGLISH),
      label: "zh-Hans",
      target: "ja",
      list: ["en"],
    },
    {
      name: "the target language beside one in the same letters in each caption",
      captions: inBoth(SPANISH, ENGLISH).map((caption) => caption.replace("\n", " ")),
      label: "es",
      target: "es",
    },
    {
      name: "a language on the list with a few captions in another",
      captions: [...repeat(ENGLISH, 60), SPANISH[0]!],
      label: "en",
      target: "zh-Hans",
      list: ["en"],
    },
  ])("is yes for $name", async (track) => {
    await expect(answer(track)).resolves.toBe(true)
  })

  it.each<Case>([
    { name: "a language not on the list", captions: ENGLISH, label: "en", target: "zh-Hans" },
    {
      name: "Simplified for Traditional",
      captions: SIMPLIFIED,
      label: "zh-Hans",
      target: "zh-Hant",
    },
    {
      name: "Traditional for Simplified that the site calls only zh",
      captions: TRADITIONAL,
      label: "zh",
      target: "zh-Hans",
    },
    {
      name: "Cantonese for Traditional",
      captions: CANTONESE,
      label: "yue",
      target: "zh-Hans",
      list: ["zh-Hant"],
    },
    {
      name: "the Portuguese of another country",
      captions: PORTUGUESE,
      label: "pt-PT",
      target: "pt-BR",
    },
    {
      name: "a few short captions without a name",
      captions: ["Let's go out", "Come on", "All right"],
      label: "",
      target: "zh-Hans",
      list: ["en"],
    },
    {
      name: "Chinese with an English word in each caption",
      captions: ["今天教大家用 Photoshop 修图", "先打开 Photoshop 的菜单", "然后把 Logo 拖进来"],
      label: "zh-Hans",
      target: "ja",
      list: ["en"],
    },
    {
      name: "one in six captions in a language not on the list",
      captions: [...repeat(SIMPLIFIED, 50), ...repeat(ENGLISH, 10)],
      label: "zh",
      target: "zh-Hant",
      list: ["zh-Hans"],
    },
  ])("is no for $name", async (track) => {
    await expect(answer(track)).resolves.toBe(false)
  })

  it("reads a long track to its end", async () => {
    const captions = [...repeat(ENGLISH, 2_000), ...repeat(SPANISH, 1_000)]
    await expect(answer({ name: "", captions, label: "en", target: "en" })).resolves.toBe(false)
    await expect(
      answer({ name: "", captions, label: "en", target: "en", list: ["es"] }),
    ).resolves.toBe(true)
  })
})
