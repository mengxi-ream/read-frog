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
const KOREAN =
  "혼자 운전해서 출근하는 사람은 매주 세 시간 넘게 잠을 덜 자고, 기차를 타는 사람은 길에서 조금 더 잡니다."
const NAMES =
  "nasa NASA Making the seemingly impossible, possible. Stennis Space Center Andrew McCarthy national archaeology National Geographic Society Van Gogh Museum"
const ENGLISH = "People who drive to work alone lose more than three hours of sleep every week. "

afterEach(() => {
  document.documentElement.removeAttribute("lang")
  document.body.replaceChildren()
})

it.each([
  ["Chinese with as much English in it", "en", `${SIMPLIFIED} ${ENGLISH}`.repeat(6), "zh"],
  ["Chinese that names something Japanese", "", `${TRADITIONAL.repeat(3)}「となりのトトロ」`, "zh"],
  ["Japanese", "en", `${JAPANESE} ${ENGLISH}`.repeat(6), "ja"],
  ["Korean", "en", `${KOREAN} ${ENGLISH}`.repeat(6), "ko"],
  ["English under a Chinese interface", "zh-CN", `${SIMPLIFIED} ${ENGLISH.repeat(5)}`, "en"],
  ["a few English words under a Chinese interface", "zh-CN", `${SIMPLIFIED} ${ENGLISH}`, "en"],
  // Franc takes it for Scots, which isn't one of our languages.
  ["no language from the interface's", "zh-CN", `登录 注册 ${NAMES}`, null],
])("tells %s", async (_name, lang, words, language) => {
  document.documentElement.lang = lang
  document.body.textContent = words
  expect(await findPageLanguage()).toBe(language)
})

it("leaves out what the page doesn't show, and our own translations", async () => {
  document.body.innerHTML = `
    <ul style="visibility: hidden">${`<li>${JAPANESE}</li>`.repeat(9)}</ul>
    <p>${TRADITIONAL}<span class="${CONTENT_WRAPPER_CLASS}"><span>${ENGLISH.repeat(9)}</span></span></p>
    <p ${TRANSLATION_ONLY_ATTRIBUTE}="">${ENGLISH.repeat(9)}</p>`
  expect(await findPageLanguage()).toBe("zh")
})
