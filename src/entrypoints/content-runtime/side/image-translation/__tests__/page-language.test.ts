// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest"
import { CONTENT_WRAPPER_CLASS, TRANSLATION_ONLY_ATTRIBUTE } from "@/utils/constants/dom-labels"
import { findPageLanguage } from "../page-language"

const SIMPLIFIED =
  "独自开车上班的人，每周少睡三个半小时以上。坐火车的人可以在路上补觉，情况要好一些。"
const TRADITIONAL =
  "獨自開車上班的人，每週少睡三個半小時以上。坐火車的人可以在路上補眠，情況會好一些。"
const JAPANESE =
  "寒い夜が続いています。この冬いちばん売れている毛布は、軽くて厚く、洗濯機で洗えます。"
/** The labels of a site whose interface is Japanese. */
const LABELS = "ホーム 検索 ログイン フォロー"
const CROATIAN =
  "Ljudi koji sami voze na posao svaki tjedan izgube više od tri sata sna, a oni koji putuju vlakom mogu dio toga nadoknaditi na putu."
const INDONESIAN =
  "Orang yang menyetir sendiri ke kantor kehilangan lebih dari tiga jam tidur setiap minggu, sedangkan penumpang kereta bisa tidur di jalan."
const ENGLISH = "People who drive to work alone lose more than three hours of sleep every week. "

afterEach(() => {
  document.title = ""
  document.documentElement.removeAttribute("lang")
  document.body.replaceChildren()
})

it.each([
  [
    "Chinese under a title with kana",
    "zh-CN",
    "哔哩哔哩 (゜-゜)つロ 干杯~-bilibili",
    SIMPLIFIED,
    "zh-Hans",
  ],
  [
    "Chinese that names something Japanese",
    "zh-TW",
    "",
    `${TRADITIONAL.repeat(3)}「となりのトトロ」`,
    "zh-Hant",
  ],
  ["Traditional Chinese that isn't declared", "", "", TRADITIONAL, "zh-Hant"],
  ["Traditional Chinese declared as Chinese", "zh", "", TRADITIONAL, "zh-Hant"],
  ["Simplified Chinese declared as Chinese", "zh", "", SIMPLIFIED, "zh-Hans"],
  ["Japanese", "", "", JAPANESE, "ja"],
  ["Japanese in a title over pictures alone", "", JAPANESE, "", "ja"],
  ["Japanese in kanji alone, declared", "ja", "東京国立博物館", "特別展示室", "ja"],
  ["Chinese on a Japanese site", "ja", "", `${LABELS} ${SIMPLIFIED.repeat(4)}`, "zh-Hans"],
  ["Croatian, which looks like Bosnian", "hr", "", CROATIAN, "hr"],
  ["Bosnian, which looks like Croatian", "bs", "", CROATIAN, "bs"],
  ["Indonesian, which looks like Malay", "id", "", INDONESIAN, "id"],
  ["Malay, which looks like Indonesian", "ms", "", INDONESIAN, "ms"],
  ["English under another declaration", "id", "", ENGLISH.repeat(2), "en"],
])("tells %s", async (_name, lang, title, words, language) => {
  if (lang) document.documentElement.lang = lang
  document.title = title
  document.body.textContent = words
  expect(await findPageLanguage()).toBe(language)
})

it("leaves out what the page doesn't show, and our own translations", async () => {
  document.body.innerHTML = `
    <ul style="visibility: hidden">${`<li>${JAPANESE}</li>`.repeat(9)}</ul>
    <p>${TRADITIONAL}<span class="${CONTENT_WRAPPER_CLASS}"><span>${ENGLISH.repeat(9)}</span></span></p>
    <p ${TRANSLATION_ONLY_ATTRIBUTE}="">${ENGLISH.repeat(9)}</p>`
  expect(await findPageLanguage()).toBe("zh-Hant")
})
