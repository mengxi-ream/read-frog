import type { LanguageTag } from "@read-frog/definitions"
import type {
  DictionarySlot,
  ImproveWritingSlot,
  SentenceAnalysisSlot,
} from "@read-frog/layout-engine/presets"
import type {
  SelectionToolbarCustomActionOutputField,
  SelectionToolbarCustomActionSampleData,
} from "@/types/config/selection-toolbar"
import type { SupportedUiLocale } from "@/utils/i18n/locales"
import { contentLocaleFor, langCodeOfLocale } from "./labels"
import {
  getDictionarySlots,
  getImproveWritingSlots,
  getSentenceAnalysisSlots,
  isImproveWritingShaped,
  isSentenceAnalysisShaped,
} from "./slots"
import { SENTENCE_ANALYSIS_WORDS_ID_RE } from "./words-layout"

// Sample data for the layout preview on the options page: the selection, the
// language the answer is written for, and a value per output field, keyed by
// field id so it survives a rename. A custom action saves its sample data; a
// built-in action's preview generates it. v107-to-v108 holds a frozen copy of
// what is generated here, for the custom actions it gave sample data to.
//
// Samples are answers written in a language the extension has words in, keyed
// by that language's UI locale: a new sample is written in the reader's
// language (see contentLocaleFor), and its target language is the locale's own.

// A worked Dictionary answer per language, so the preview reads like a lookup
// by someone who reads that language: an English word explained in it, or, in
// English, a Chinese word explained in English.
interface DictionarySample {
  selection: string
  values: Record<DictionarySlot, string>
}

function englishWordSample(
  definition: string,
  contextTranslation: string,
  memoryTips: string,
): DictionarySample {
  return {
    selection: "blossoms",
    values: {
      term: "blossom",
      phonetic: "/ˈblɒs.əm/",
      partOfSpeech: "noun",
      definition,
      context: "The ephemeral beauty of cherry blossoms reminds us to cherish each moment.",
      contextTerm: '[{"text":"blossoms"}]',
      contextTranslation,
      difficulty: "B2",
      memoryTips,
    },
  }
}

const DICTIONARY_SAMPLES: Record<SupportedUiLocale, DictionarySample> = {
  en: {
    selection: "珍惜",
    values: {
      term: "珍惜",
      phonetic: "zhēnxī",
      partOfSpeech: "verb",
      definition: "to cherish; to treasure; to value highly",
      context: "樱花短暂的美丽提醒我们珍惜每一刻。",
      contextTerm: '[{"text":"珍惜"}]',
      contextTranslation:
        "The fleeting beauty of cherry blossoms reminds us to cherish every moment.",
      difficulty: "B1",
      memoryTips:
        "Characters: 珍 (treasure, with 王 for jade) + 惜 (to value, with 忄 for heart): hold something dear like jade.\nCollocation: 珍惜时间 = to make the most of your time; 珍惜机会 = to value a chance.",
    },
  },
  "zh-CN": englishWordSample(
    "花；花朵（尤指果树的花）",
    "樱花短暂的美丽提醒我们珍惜每一刻。",
    "词源：和 bloom（开花）同源，bl- 开头的 bloom、blossom 都和开花有关\n近义词：bloom 多指花开的状态，blossom 常指果树（樱桃、苹果）的花",
  ),
  "zh-TW": englishWordSample(
    "花；花朵（尤指果樹的花）",
    "櫻花短暫的美麗提醒我們珍惜每一刻。",
    "字源：和 bloom（開花）同源，bl- 開頭的 bloom、blossom 都和開花有關\n近義詞：bloom 多指花開的狀態，blossom 常指果樹（櫻桃、蘋果）的花",
  ),
  ja: englishWordSample(
    "花（特に果樹の花）",
    "桜のはかない美しさは、一瞬一瞬を大切にするよう私たちに思い出させてくれる。",
    "語源：bloom（花が咲く）と同じ語源で、bl- で始まる bloom・blossom はどちらも花に関わる語\n類義語：bloom は花が咲いている状態、blossom は特に果樹（桜・りんご）の花",
  ),
  ko: englishWordSample(
    "꽃 (특히 과일나무의 꽃)",
    "벚꽃의 덧없는 아름다움은 매 순간을 소중히 여기라고 우리에게 일깨워 준다.",
    "어원: bloom(꽃이 피다)과 어원이 같아, bl-로 시작하는 bloom·blossom은 모두 꽃과 관련된 말\n유의어: bloom은 꽃이 핀 상태, blossom은 특히 과일나무(벚나무·사과나무)의 꽃",
  ),
  ru: englishWordSample(
    "цветок; цветение (особенно плодовых деревьев)",
    "Мимолётная красота цветущей вишни напоминает нам ценить каждое мгновение.",
    "Происхождение: однокоренное с bloom («цвести»), и оба слова на bl- связаны с цветением\nСиноним: bloom — само цветение, blossom — цветы плодовых деревьев (вишни, яблони)",
  ),
  tr: englishWordSample(
    "çiçek (özellikle meyve ağaçlarının çiçeği)",
    "Kiraz çiçeklerinin geçici güzelliği bize her anın kıymetini bilmemizi hatırlatır.",
    "Köken: bloom (çiçek açmak) ile aynı kökten gelir; bl- ile başlayan iki kelime de çiçekle ilgilidir\nEş anlamlı: bloom çiçek açma hâlidir, blossom ise özellikle meyve ağaçlarının (kiraz, elma) çiçeğidir",
  ),
  vi: englishWordSample(
    "hoa (đặc biệt là hoa của cây ăn quả)",
    "Vẻ đẹp phù du của hoa anh đào nhắc nhở chúng ta trân trọng từng khoảnh khắc.",
    "Nguồn gốc: cùng gốc với bloom (nở hoa); hai từ bắt đầu bằng bl- này đều liên quan đến hoa\nTừ đồng nghĩa: bloom là trạng thái nở hoa, blossom thường là hoa của cây ăn quả (anh đào, táo)",
  ),
  es: englishWordSample(
    "flor (especialmente la de un árbol frutal)",
    "La belleza efímera de los cerezos en flor nos recuerda valorar cada momento.",
    "Origen: comparte raíz con bloom (florecer); las dos palabras con bl- tienen que ver con las flores\nSinónimo: bloom es el hecho de florecer; blossom, la flor de un árbol frutal (cerezo, manzano)",
  ),
  az: englishWordSample(
    "çiçək (xüsusilə meyvə ağacının çiçəyi)",
    "Albalı çiçəklərinin ötəri gözəlliyi bizə hər anın qədrini bilməyi xatırladır.",
    "Mənşə: bloom (çiçəkləmək) ilə eyni kökdəndir; bl- ilə başlayan hər iki söz çiçəklə bağlıdır\nSinonim: bloom çiçəkləmə halıdır, blossom isə xüsusilə meyvə ağaclarının (albalı, alma) çiçəyidir",
  ),
}

// A Sentence Analysis answer per language, the same way round as the
// dictionary's: an English sentence explained in that language, or, in
// English, a Chinese sentence explained in English. The annotations are real
// answers to the built-in prompt (gpt-6-luna for the English sentence,
// deepseek-chat for the Chinese one, the modified word of an attributive added
// from another model's answer), with notes written in so the preview shows
// them; models add a note only when the keys cannot say it. They travel as a
// compact JSON array inside a string, like a model writes them, which the
// preview's replay streams in a chunk at a time.
interface SentenceAnalysisSample {
  selection: string
  values: Record<SentenceAnalysisSlot, string>
}

interface SentenceAnalysisAnnotation {
  text: string
  type: string
  form?: string
  sense?: string
  head?: string
  obstacle?: string
  restore?: string
  note?: string
}

function sentenceAnalysisValues(
  annotations: SentenceAnalysisAnnotation[],
  translation: string,
): Record<SentenceAnalysisSlot, string> {
  return { annotations: JSON.stringify(annotations), translation }
}

const ENGLISH_SENTENCE =
  "The committee has postponed the decision which was expected last week, citing concerns that the proposal, if implemented hastily, could undermine public trust."

// `notes`: why the committee postponed; where the subject's verb is.
function englishSentenceSample(
  notes: [reason: string, verb: string],
  translation: string,
): SentenceAnalysisSample {
  return {
    selection: ENGLISH_SENTENCE,
    values: sentenceAnalysisValues(
      [
        { text: "The committee", type: "subject" },
        { text: "has postponed", type: "predicate" },
        { text: "the decision which was expected last week", type: "object" },
        {
          text: "which was expected last week",
          type: "attributive",
          form: "clause",
          head: "decision",
        },
        { text: "which", type: "connector" },
        { text: "was expected", type: "predicate", obstacle: "passive" },
        { text: "last week", type: "adverbial" },
        {
          text: "citing concerns that the proposal, if implemented hastily, could undermine public trust",
          type: "adverbial",
          form: "present-participle",
          sense: "cause",
          note: notes[0],
        },
        { text: "concerns", type: "object" },
        {
          text: "that the proposal, if implemented hastily, could undermine public trust",
          type: "appositive",
          form: "clause",
          head: "concerns",
        },
        { text: "that", type: "connector" },
        { text: "the proposal", type: "subject", note: notes[1] },
        {
          text: "if implemented hastily",
          type: "adverbial",
          form: "clause",
          sense: "condition",
          obstacle: "ellipsis",
          restore: "if the proposal is implemented hastily",
        },
        { text: "if", type: "connector" },
        { text: "implemented", type: "predicate", obstacle: "passive" },
        { text: "could undermine", type: "predicate" },
        { text: "public trust", type: "object" },
      ],
      translation,
    ),
  }
}

const SENTENCE_ANALYSIS_SAMPLES: Record<SupportedUiLocale, SentenceAnalysisSample> = {
  en: {
    selection: "虽然这个方案成本很高，但大多数专家认为它是解决城市交通拥堵的唯一办法。",
    values: sentenceAnalysisValues(
      [
        { text: "虽然这个方案成本很高", type: "adverbial", form: "clause", sense: "concession" },
        { text: "虽然", type: "connector" },
        { text: "这个方案", type: "subject" },
        {
          text: "成本很高",
          type: "predicate",
          note: "A subject and predicate acting as the predicate",
        },
        { text: "但", type: "connector", note: "Pairs with 虽然; English keeps only one" },
        { text: "大多数专家", type: "subject" },
        { text: "认为", type: "predicate" },
        { text: "它是解决城市交通拥堵的唯一办法", type: "object", form: "clause", head: "认为" },
        { text: "它", type: "subject" },
        { text: "是", type: "predicate" },
        { text: "解决城市交通拥堵的唯一办法", type: "complement" },
        { text: "解决城市交通拥堵的", type: "attributive", head: "办法" },
      ],
      "Although this plan is very costly, most experts believe it is the only way to solve urban traffic congestion.",
    ),
  },
  "zh-CN": englishSentenceSample(
    ["说明推迟的理由", "它的谓语是插入语后面的 could undermine"],
    "委员会推迟了原定于上周做出的决定，理由是担心该提案如果仓促实施，可能会损害公众信任。",
  ),
  "zh-TW": englishSentenceSample(
    ["說明延後的理由", "它的述語是插入語後面的 could undermine"],
    "委員會延後了原定於上週做出的決定，理由是擔心該提案若倉促實施，可能會損害公眾信任。",
  ),
  ja: englishSentenceSample(
    ["延期の理由を示す", "述語は挿入句の後の could undermine"],
    "委員会は、提案を性急に実施すれば国民の信頼を損ないかねないとの懸念を理由に、先週予定されていた決定を延期した。",
  ),
  ko: englishSentenceSample(
    ["연기한 이유를 밝힘", "서술어는 삽입구 뒤의 could undermine"],
    "위원회는 제안이 성급하게 시행되면 대중의 신뢰를 훼손할 수 있다는 우려를 들어 지난주로 예정되었던 결정을 연기했다.",
  ),
  ru: englishSentenceSample(
    ["Объясняет причину отсрочки", "Его сказуемое — could undermine после вставки"],
    "Комитет отложил решение, которого ожидали на прошлой неделе, сославшись на опасения, что предложение, если его поспешно реализовать, может подорвать доверие общества.",
  ),
  tr: englishSentenceSample(
    ["Ertelemenin gerekçesini verir", "Yüklemi ara sözden sonraki could undermine"],
    "Komite, teklifin aceleyle uygulanması halinde kamuoyunun güvenini sarsabileceği endişesini gerekçe göstererek geçen hafta beklenen kararı erteledi.",
  ),
  vi: englishSentenceSample(
    ["Nêu lý do hoãn quyết định", "Vị ngữ của nó là could undermine sau phần chèn"],
    "Ủy ban đã hoãn quyết định vốn được chờ đợi từ tuần trước, viện dẫn lo ngại rằng đề xuất này, nếu được thực thi vội vàng, có thể làm suy giảm lòng tin của công chúng.",
  ),
  es: englishSentenceSample(
    ["Da el motivo del aplazamiento", "Su verbo es could undermine, tras el inciso"],
    "El comité ha aplazado la decisión que se esperaba la semana pasada, alegando la preocupación de que la propuesta, si se aplica con prisas, podría socavar la confianza pública.",
  ),
  az: englishSentenceSample(
    ["Təxirə salmanın səbəbini göstərir", "Onun xəbəri ara sözdən sonrakı could undermine-dir"],
    "Komitə təklifin tələsik həyata keçirilərsə ictimai etimadı sarsıda biləcəyi ilə bağlı narahatlıqları əsas gətirərək keçən həftə gözlənilən qərarı təxirə saldı.",
  ),
}

// An Improve Writing answer per language, the same way round as the others:
// an English email to a professor marked in that language, or, in English, a
// Chinese learner's sentence marked in English. Each shows every tier — an
// error with a short fix written between the lines, an awkward phrase whose
// longer fix leaves a pen mark, a choice worth keeping — and the setting the
// marks are judged against.
interface ImproveWritingSample {
  selection: string
  values: Record<ImproveWritingSlot, string>
}

interface ImproveWritingMark {
  text: string
  fix?: string
  type: string
  tag?: string
  note: string
}

const ENGLISH_EMAIL =
  "Dear Professor Lee, I want to know if you are free tomorrow. I have some questions about the homework and hope you can explain me."

// The email's marks and summary in one language: the greeting that works,
// the request's tone, and explain's object.
function englishEmailSample(words: {
  setting: string
  greeting: string
  toneTag: string
  tone: string
  explain: string
  summary: string
}): ImproveWritingSample {
  const marks: ImproveWritingMark[] = [
    { text: "Dear Professor Lee,", type: "good", note: words.greeting },
    {
      text: "I want to know if you are free tomorrow",
      fix: "I was wondering if you might be free tomorrow",
      type: "register",
      tag: words.toneTag,
      note: words.tone,
    },
    {
      text: "explain me",
      fix: "explain them to me",
      type: "grammar",
      tag: "explain",
      note: words.explain,
    },
  ]
  return {
    selection: ENGLISH_EMAIL,
    values: {
      setting: words.setting,
      annotations: JSON.stringify(marks),
      improved:
        "Dear Professor Lee, I was wondering if you might be free tomorrow. I have some questions about the homework and hope you can explain them to me.",
      summary: words.summary,
    },
  }
}

const IMPROVE_WRITING_SAMPLES: Record<SupportedUiLocale, ImproveWritingSample> = {
  en: {
    selection: "我昨天去商店想买三个书，可是我没有带钱，所以我不买了。",
    values: {
      setting: "Casual · practice chat",
      annotations: JSON.stringify([
        {
          text: "去商店想买",
          type: "good",
          note: "Natural serial verbs: go somewhere to do something.",
        },
        {
          text: "三个书",
          fix: "三本书",
          type: "grammar",
          tag: "measure",
          note: "Books take the measure word 本, not the generic 个.",
        },
        {
          text: "可是我没有带钱",
          fix: "结果忘了带钱",
          type: "unnatural",
          tag: "结果",
          note: "结果 tells how it turned out; 忘了带钱 says what happened.",
        },
        {
          text: "所以我不买了",
          fix: "就没买成",
          type: "grammar",
          tag: "不 vs 没",
          note: "Negate past events with 没; 没买成 means you couldn't buy them.",
        },
      ] satisfies ImproveWritingMark[]),
      improved: "我昨天去商店想买三本书，结果忘了带钱，就没买成。",
      summary: "Clear meaning; watch the measure word and 没 for the past.",
    },
  },
  "zh-CN": englishEmailSample({
    setting: "正式 · 写给教授的邮件",
    greeting: "称呼得体：Professor + 姓",
    toneTag: "语气",
    tone: "对教授直接说 I want 显得生硬，I was wondering 更委婉",
    explain: "explain 不直接接人：explain sth to sb",
    summary: "称呼得体，但请求的语气对教授来说有点生硬。",
  }),
  "zh-TW": englishEmailSample({
    setting: "正式 · 寫給教授的郵件",
    greeting: "稱呼得體：Professor + 姓",
    toneTag: "語氣",
    tone: "對教授直接說 I want 顯得生硬，I was wondering 更委婉",
    explain: "explain 不直接接人：explain sth to sb",
    summary: "稱呼得體，但請求的語氣對教授來說有點生硬。",
  }),
  ja: englishEmailSample({
    setting: "フォーマル · 教授へのメール",
    greeting: "Professor + 姓の呼びかけは適切",
    toneTag: "語調",
    tone: "教授に I want は直接的すぎる。I was wondering の方が丁寧",
    explain: "explain は人を直接目的語にしない：explain sth to sb",
    summary: "呼びかけは適切だが、依頼の口調が教授には少し直接的すぎる。",
  }),
  ko: englishEmailSample({
    setting: "격식 · 교수님께 보내는 메일",
    greeting: "Professor + 성으로 부른 호칭이 적절해요",
    toneTag: "어조",
    tone: "교수님께 I want는 너무 직접적이에요. I was wondering이 더 공손해요",
    explain: "explain 뒤에 사람을 바로 쓰지 않아요: explain sth to sb",
    summary: "호칭은 적절하지만 부탁하는 어조가 교수님께는 조금 딱딱해요.",
  }),
  ru: englishEmailSample({
    setting: "Официально · письмо профессору",
    greeting: "Уместное обращение: Professor + фамилия",
    toneTag: "тон",
    tone: "I want звучит резко для профессора; I was wondering вежливее",
    explain: "После explain не ставят человека: explain sth to sb",
    summary: "Обращение уместное, но просьба звучит для профессора резковато.",
  }),
  tr: englishEmailSample({
    setting: "Resmî · hocaya e-posta",
    greeting: "Uygun hitap: Professor + soyadı",
    toneTag: "ton",
    tone: "Hocaya I want fazla doğrudan; I was wondering daha kibar",
    explain: "explain doğrudan kişi almaz: explain sth to sb",
    summary: "Hitap uygun, ama rica bir hoca için biraz fazla doğrudan.",
  }),
  vi: englishEmailSample({
    setting: "Trang trọng · email gửi giáo sư",
    greeting: "Cách xưng hô phù hợp: Professor + họ",
    toneTag: "giọng",
    tone: "Nói I want với giáo sư hơi thẳng; I was wondering lịch sự hơn",
    explain: "explain không đi thẳng với người: explain sth to sb",
    summary: "Xưng hô phù hợp, nhưng lời nhờ hơi thẳng với một giáo sư.",
  }),
  es: englishEmailSample({
    setting: "Formal · correo a un profesor",
    greeting: "Saludo adecuado: Professor + apellido",
    toneTag: "tono",
    tone: "I want suena brusco con un profesor; I was wondering es más cortés",
    explain: "explain no lleva a la persona directa: explain sth to sb",
    summary: "El saludo es adecuado, pero la petición suena algo brusca para un profesor.",
  }),
  az: englishEmailSample({
    setting: "Rəsmi · professora məktub",
    greeting: "Uyğun müraciət: Professor + soyad",
    toneTag: "ton",
    tone: "Professora I want çox birbaşadır; I was wondering daha nəzakətlidir",
    explain: "explain şəxsi birbaşa qəbul etmir: explain sth to sb",
    summary: "Müraciət uyğundur, amma xahiş professor üçün bir az kəskin səslənir.",
  }),
}

// The word list of "Sentence Analysis (with Vocabulary)" for the sample
// sentence: each word with its part of speech and meaning in the UI language.
function wordList(items: ReadonlyArray<readonly [word: string, pos: string, meaning: string]>) {
  return JSON.stringify(items.map(([word, pos, meaning]) => ({ word, pos, meaning })))
}

// For ENGLISH_SENTENCE: the words for a verb and an adverb, then what
// "postpone", "hastily" and "undermine" mean.
function englishSentenceWords(
  [verb, adverb]: readonly [string, string],
  [postpone, hastily, undermine]: readonly [string, string, string],
) {
  return wordList([
    ["postpone", verb, postpone],
    ["hastily", adverb, hastily],
    ["undermine", verb, undermine],
  ])
}

const SENTENCE_ANALYSIS_WORD_SAMPLES: Record<SupportedUiLocale, string> = {
  en: wordList([
    ["方案", "noun", "plan; proposal"],
    ["成本", "noun", "cost"],
    ["拥堵", "noun", "congestion"],
  ]),
  "zh-CN": englishSentenceWords(["动词", "副词"], ["推迟", "仓促地", "损害；削弱"]),
  "zh-TW": englishSentenceWords(["動詞", "副詞"], ["延後", "倉促地", "損害；削弱"]),
  ja: englishSentenceWords(["動詞", "副詞"], ["延期する", "性急に", "損なう"]),
  ko: englishSentenceWords(["동사", "부사"], ["연기하다", "성급하게", "훼손하다"]),
  es: englishSentenceWords(["verbo", "adverbio"], ["aplazar", "apresuradamente", "socavar"]),
  ru: englishSentenceWords(["глагол", "наречие"], ["откладывать", "поспешно", "подрывать"]),
  tr: englishSentenceWords(["fiil", "zarf"], ["ertelemek", "aceleyle", "sarsmak"]),
  vi: englishSentenceWords(["động từ", "trạng từ"], ["hoãn lại", "vội vàng", "làm suy yếu"]),
  az: englishSentenceWords(["feil", "zərf"], ["təxirə salmaq", "tələsik", "sarsıtmaq"]),
}

type Field = SelectionToolbarCustomActionOutputField
type SampleData = SelectionToolbarCustomActionSampleData

// A number field's sample. Every sample value is text, like a model's answer;
// the layout scope converts a number field's.
const SAMPLE_NUMBER = "3"

// How many items a sample list has: enough to show a list, and one of them
// saved before (the preview's `notebase.find`).
const SAMPLE_LIST_LENGTH = 3

// A sample for a field asked for as a JSON list of objects: its description
// names the items' keys in double quotes, as the presets' do. Each key's
// value is the key, numbered. Null for any other field.
function sampleListFor(description: string): string | null {
  if (!/json/i.test(description)) return null
  const keys = [
    ...new Set(Array.from(description.matchAll(/"([a-z_][\w-]*)"/gi), ([, key]) => key!)),
  ]
  if (keys.length === 0) return null
  return JSON.stringify(
    Array.from({ length: SAMPLE_LIST_LENGTH }, (_item, index) =>
      Object.fromEntries(keys.map((key) => [key, `${key} ${index + 1}`])),
    ),
  )
}

// The value a new sample gives a field of `outputSchema`, written in `locale`:
// a number for a number field, the curated text for a field a generated card
// places, a list for a field asked for as one, else the field's own name.
function sampleValueFor(
  outputSchema: readonly Field[],
  locale: SupportedUiLocale,
): (field: Field) => string {
  const curatedByFieldId = new Map<string, string>()
  const place = <S extends string>(
    slots: Partial<Record<S, Field>>,
    curated: Readonly<Record<S, string>>,
  ) => {
    for (const [slot, field] of Object.entries(slots) as Array<[S, Field | undefined]>) {
      if (field) curatedByFieldId.set(field.id, curated[slot])
    }
  }
  place<DictionarySlot>(getDictionarySlots(outputSchema), DICTIONARY_SAMPLES[locale].values)
  place<SentenceAnalysisSlot>(
    getSentenceAnalysisSlots(outputSchema),
    SENTENCE_ANALYSIS_SAMPLES[locale].values,
  )
  place<ImproveWritingSlot>(
    getImproveWritingSlots(outputSchema),
    IMPROVE_WRITING_SAMPLES[locale].values,
  )
  for (const field of outputSchema) {
    if (SENTENCE_ANALYSIS_WORDS_ID_RE.test(field.id)) {
      curatedByFieldId.set(field.id, SENTENCE_ANALYSIS_WORD_SAMPLES[locale])
    }
  }
  return (field) => {
    if (field.type === "number") return SAMPLE_NUMBER
    return curatedByFieldId.get(field.id) ?? sampleListFor(field.description) ?? field.name
  }
}

// A new sample for an action with `outputSchema`, written for a reader of
// `targetCode`. Its selection is the sentence analysis sample's for a
// sentence-analysis-shaped action, the Improve Writing sample's for an
// Improve-Writing-shaped one, else the dictionary sample's.
export function createLayoutSampleData(
  outputSchema: readonly Field[],
  targetCode: LanguageTag,
): SampleData {
  const locale = contentLocaleFor(targetCode)
  const { selection } = isSentenceAnalysisShaped(outputSchema)
    ? SENTENCE_ANALYSIS_SAMPLES[locale]
    : isImproveWritingShaped(outputSchema)
      ? IMPROVE_WRITING_SAMPLES[locale]
      : DICTIONARY_SAMPLES[locale]
  const valueOf = sampleValueFor(outputSchema, locale)
  return {
    selection,
    targetCode: langCodeOfLocale(locale),
    values: Object.fromEntries(outputSchema.map((field) => [field.id, valueOf(field)])),
  }
}

// `sampleData` kept in step with `outputSchema`: a field it has no value for
// gets a new one, in the sample's language, and the values of fields that are
// gone are dropped. Without sample data (a built-in action, or sample data
// that could not be read), a new sample for a reader of `targetCode`.
export function syncLayoutSampleData(
  sampleData: SampleData | undefined,
  outputSchema: readonly Field[],
  targetCode: LanguageTag,
): SampleData {
  if (!sampleData) return createLayoutSampleData(outputSchema, targetCode)
  const valueOf = sampleValueFor(outputSchema, contentLocaleFor(sampleData.targetCode))
  const { values } = sampleData
  return {
    ...sampleData,
    values: Object.fromEntries(
      outputSchema.map((field) => [
        field.id,
        Object.hasOwn(values, field.id) ? values[field.id]! : valueOf(field),
      ]),
    ),
  }
}

// The values a layout reads, keyed by field NAME like a model's structured
// output. `sampleData` is in step with `outputSchema` (syncLayoutSampleData);
// a field it has no value for reads as blank.
export function layoutSampleValues(
  sampleData: SampleData,
  outputSchema: readonly Field[],
): Record<string, string> {
  const values: Record<string, string> = {}
  for (const field of outputSchema) {
    // defineProperty: a field named `__proto__` must stay an own key.
    Object.defineProperty(values, field.name, {
      value: Object.hasOwn(sampleData.values, field.id) ? sampleData.values[field.id] : "",
      enumerable: true,
      writable: true,
      configurable: true,
    })
  }
  return values
}

// The partial results a stream would deliver on the way to `values`: fields
// arrive in schema order, strings grow a chunk at a time (never splitting a
// surrogate pair), and every frame extends the one before it. Starts with {}
// (everything pending) and ends with the complete values.
export function buildStreamingFrames(
  values: Readonly<Record<string, unknown>>,
  outputSchema: SelectionToolbarCustomActionOutputField[],
  options: { maxFrames?: number } = {},
): Array<Record<string, unknown>> {
  const entries: Array<[name: string, value: unknown]> = []
  const seen = new Set<string>()
  for (const field of outputSchema) {
    if (seen.has(field.name) || !Object.hasOwn(values, field.name)) continue
    seen.add(field.name)
    entries.push([field.name, values[field.name]])
  }

  const totalChars = entries.reduce(
    (sum, [, value]) => sum + (typeof value === "string" ? Array.from(value).length : 0),
    0,
  )
  const step = Math.max(1, Math.ceil(totalChars / Math.max(1, options.maxFrames ?? 60)))

  const frames: Array<Record<string, unknown>> = [{}]
  let current: Record<string, unknown> = {}
  const push = (name: string, value: unknown) => {
    current = { ...current }
    Object.defineProperty(current, name, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    })
    frames.push(current)
  }

  for (const [name, value] of entries) {
    if (typeof value !== "string" || value === "") {
      push(name, value)
      continue
    }
    const chars = Array.from(value)
    for (let end = step; ; end += step) {
      push(name, chars.slice(0, Math.min(end, chars.length)).join(""))
      if (end >= chars.length) break
    }
  }
  return frames
}
