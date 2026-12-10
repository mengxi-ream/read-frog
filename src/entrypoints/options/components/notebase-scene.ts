import type { SupportedUiLocale } from "@/utils/i18n/locales"
import { useAtomValue } from "jotai"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { contentLocaleFor } from "@/utils/layout-host/labels"

/**
 * The words in the previews of the Notebase and Connect AI assistants pages. A student saves the
 * hard words of an English article about polar bears, and later reviews them. The words stay in
 * English, as in the article; what explains them is in the reader's language. The website's own
 * labels (tabs, buttons, ratings) are the website's wording in that language (apps/www/messages in
 * the monorepo); the website has no Azerbaijani, so its English stands in.
 */
export interface NotebaseScene {
  /** The notebase the words are saved to. */
  notebaseName: string
  /** What Read Frog calls a notebase. */
  notebaseLabel: string
  wordField: string
  meaningField: string
  meanings: Record<"abandon" | "habitat" | "decline" | "sustainable", string>
  /** The answer on habitat's card, a little fuller than its cell. */
  habitatAnswer: string
  /** The card template's name, as the review card's tag shows it. */
  template: string

  /** The AI client's chat: the article sent to it, the request, the tool call and the reply. */
  articleMeta: string
  request: string
  productName: string
  toolResult: string
  reply: string
  replyPlaceholder: string

  /** The website's notebase and review pages. */
  notesTab: string
  templatesTab: string
  statisticsTab: string
  review: string
  newNote: string
  answerHidden: string
  revealAnswer: string
  ratings: [again: string, hard: string, good: string, easy: string]
  intervals: [string, string, string, string]
}

const WEBSITE_EN = {
  notesTab: "Notes",
  templatesTab: "Templates & Cards",
  statisticsTab: "Statistics",
  review: "Review",
  newNote: "New note",
  answerHidden: "Answer hidden",
  revealAnswer: "Reveal Answer",
  ratings: ["Again", "Hard", "Good", "Easy"],
  intervals: ["1 min", "6 hours", "3 days", "2 weeks"],
} satisfies Partial<NotebaseScene>

export const NOTEBASE_SCENES: Record<SupportedUiLocale, NotebaseScene> = {
  en: {
    notebaseName: "Vocabulary",
    notebaseLabel: "Notebase",
    wordField: "Word",
    meaningField: "Meaning",
    meanings: {
      abandon: "to give up",
      habitat: "natural home",
      decline: "to decrease",
      sustainable: "able to last",
    },
    habitatAnswer: "the natural home of an animal or plant",
    template: "Word → Meaning",
    articleMeta: "English article · 4 pages",
    request: "Save the hard words in this article to Read Frog",
    productName: "Read Frog",
    toolResult: "Created 3 notes",
    reply: "Saved to “Vocabulary”. They’ll come up in tomorrow’s review.",
    replyPlaceholder: "Reply…",
    ...WEBSITE_EN,
  },
  "zh-CN": {
    notebaseName: "英语生词",
    notebaseLabel: "笔记库",
    wordField: "单词",
    meaningField: "释义",
    meanings: {
      abandon: "放弃",
      habitat: "栖息地",
      decline: "减少；衰退",
      sustainable: "可持续的",
    },
    habitatAnswer: "栖息地；生活环境",
    template: "单词 → 释义",
    articleMeta: "英语文章 · 4 页",
    request: "把这篇文章里的难词存进陪读蛙",
    productName: "陪读蛙",
    toolResult: "新建了 3 条笔记",
    reply: "已存进「英语生词」，明天复习时会出现。",
    replyPlaceholder: "回复…",
    notesTab: "笔记",
    templatesTab: "模板与卡片",
    statisticsTab: "统计",
    review: "复习",
    newNote: "新笔记",
    answerHidden: "答案已隐藏",
    revealAnswer: "显示答案",
    ratings: ["再来一次", "困难", "良好", "简单"],
    intervals: ["1分钟", "6小时", "3天", "2周"],
  },
  "zh-TW": {
    notebaseName: "英文單字",
    notebaseLabel: "筆記庫",
    wordField: "單字",
    meaningField: "釋義",
    meanings: {
      abandon: "放棄",
      habitat: "棲息地",
      decline: "減少；衰退",
      sustainable: "可持續的",
    },
    habitatAnswer: "棲息地；生活環境",
    template: "單字 → 釋義",
    articleMeta: "英文文章 · 4 頁",
    request: "把這篇文章裡的難詞存進陪讀蛙",
    productName: "陪讀蛙",
    toolResult: "新增了 3 則筆記",
    reply: "已存進「英文單字」，明天複習時會出現。",
    replyPlaceholder: "回覆…",
    notesTab: "筆記",
    templatesTab: "範本與卡片",
    statisticsTab: "統計",
    review: "複習",
    newNote: "新筆記",
    answerHidden: "答案已隱藏",
    revealAnswer: "顯示答案",
    ratings: ["重來", "困難", "良好", "簡單"],
    intervals: ["1分鐘", "6小時", "3天", "2週"],
  },
  ja: {
    notebaseName: "英単語",
    notebaseLabel: "Notebase",
    wordField: "単語",
    meaningField: "意味",
    meanings: {
      abandon: "あきらめる",
      habitat: "生息地",
      decline: "減少する",
      sustainable: "持続可能な",
    },
    habitatAnswer: "生息地；すみか",
    template: "単語 → 意味",
    articleMeta: "英語の記事 · 4 ページ",
    request: "この記事の難しい単語を Read Frog に保存して",
    productName: "Read Frog",
    toolResult: "メモを 3 件作成しました",
    reply: "「英単語」に保存しました。明日の復習に出てきます。",
    replyPlaceholder: "返信…",
    notesTab: "メモ",
    templatesTab: "テンプレートとカード",
    statisticsTab: "統計",
    review: "復習",
    newNote: "新しいメモ",
    answerHidden: "答えは隠されています",
    revealAnswer: "答えを表示",
    ratings: ["もう一度", "難しい", "良い", "簡単"],
    intervals: ["1分", "6時間", "3日", "2週間"],
  },
  ko: {
    notebaseName: "영어 단어장",
    notebaseLabel: "Notebase",
    wordField: "단어",
    meaningField: "뜻",
    meanings: {
      abandon: "포기하다",
      habitat: "서식지",
      decline: "감소하다",
      sustainable: "지속 가능한",
    },
    habitatAnswer: "서식지; 사는 곳",
    template: "단어 → 뜻",
    articleMeta: "영어 기사 · 4페이지",
    request: "이 기사에서 어려운 단어를 Read Frog에 저장해 줘",
    productName: "Read Frog",
    toolResult: "메모 3개를 만들었어요",
    reply: "'영어 단어장'에 저장했어요. 내일 복습에 나와요.",
    replyPlaceholder: "답장…",
    notesTab: "메모",
    templatesTab: "템플릿 및 카드",
    statisticsTab: "통계",
    review: "복습",
    newNote: "새 메모",
    answerHidden: "답이 숨겨져 있습니다",
    revealAnswer: "답 보기",
    ratings: ["다시", "어려움", "좋음", "쉬움"],
    intervals: ["1분", "6시간", "3일", "2주"],
  },
  ru: {
    notebaseName: "Английские слова",
    notebaseLabel: "Notebase",
    wordField: "Слово",
    meaningField: "Значение",
    meanings: {
      abandon: "бросить",
      habitat: "среда обитания",
      decline: "сокращаться",
      sustainable: "устойчивый",
    },
    habitatAnswer: "среда обитания; родные места",
    template: "Слово → Значение",
    articleMeta: "Статья на английском · 4 стр.",
    request: "Сохрани трудные слова из этой статьи в Read Frog",
    productName: "Read Frog",
    toolResult: "Создано 3 заметки",
    reply: "Сохранил в «Английские слова». Они появятся в завтрашнем повторении.",
    replyPlaceholder: "Ответить…",
    notesTab: "Примечания",
    templatesTab: "Шаблоны и карточки",
    statisticsTab: "Статистика",
    review: "Повторение",
    newNote: "Новая заметка",
    answerHidden: "Ответ скрыт",
    revealAnswer: "Показать ответ",
    ratings: ["Снова", "Сложно", "Хорошо", "Легко"],
    intervals: ["1 мин", "6 ч", "3 дн.", "2 нед."],
  },
  tr: {
    notebaseName: "İngilizce kelimeler",
    notebaseLabel: "Notebase",
    wordField: "Kelime",
    meaningField: "Anlam",
    meanings: {
      abandon: "vazgeçmek",
      habitat: "yaşam alanı",
      decline: "azalmak",
      sustainable: "sürdürülebilir",
    },
    habitatAnswer: "yaşam alanı; doğal ortam",
    template: "Kelime → Anlam",
    articleMeta: "İngilizce makale · 4 sayfa",
    request: "Bu makaledeki zor kelimeleri Read Frog'a kaydet",
    productName: "Read Frog",
    toolResult: "3 not oluşturuldu",
    reply: "“İngilizce kelimeler” defterine kaydettim. Yarınki tekrarda karşına çıkacaklar.",
    replyPlaceholder: "Yanıtla…",
    notesTab: "Notlar",
    templatesTab: "Şablonlar ve Kartlar",
    statisticsTab: "İstatistikler",
    review: "Tekrar",
    newNote: "Yeni not",
    answerHidden: "Yanıt gizlendi",
    revealAnswer: "Cevabı Göster",
    ratings: ["Tekrar", "Zor", "İyi", "Kolay"],
    intervals: ["1 dk", "6 sa", "3 gün", "2 hf"],
  },
  vi: {
    notebaseName: "Từ vựng tiếng Anh",
    notebaseLabel: "Notebase",
    wordField: "Từ",
    meaningField: "Nghĩa",
    meanings: {
      abandon: "từ bỏ",
      habitat: "môi trường sống",
      decline: "suy giảm",
      sustainable: "bền vững",
    },
    habitatAnswer: "môi trường sống; nơi cư trú",
    template: "Từ → Nghĩa",
    articleMeta: "Bài báo tiếng Anh · 4 trang",
    request: "Lưu các từ khó trong bài này vào Read Frog",
    productName: "Read Frog",
    toolResult: "Đã tạo 3 ghi chú",
    reply: "Đã lưu vào “Từ vựng tiếng Anh”. Ngày mai chúng sẽ xuất hiện khi ôn tập.",
    replyPlaceholder: "Trả lời…",
    notesTab: "Ghi chú",
    templatesTab: "Mẫu & Thẻ",
    statisticsTab: "Thống kê",
    review: "Ôn tập",
    newNote: "Ghi chú mới",
    answerHidden: "Câu trả lời bị ẩn",
    revealAnswer: "Hiện đáp án",
    ratings: ["Một lần nữa", "Khó", "Tốt", "Dễ"],
    intervals: ["1 phút", "6 giờ", "3 ngày", "2 tuần"],
  },
  es: {
    notebaseName: "Vocabulario de inglés",
    notebaseLabel: "Notebase",
    wordField: "Palabra",
    meaningField: "Significado",
    meanings: {
      abandon: "abandonar",
      habitat: "hábitat",
      decline: "disminuir",
      sustainable: "sostenible",
    },
    habitatAnswer: "hábitat; entorno natural",
    template: "Palabra → Significado",
    articleMeta: "Artículo en inglés · 4 páginas",
    request: "Guarda en Read Frog las palabras difíciles de este artículo",
    productName: "Read Frog",
    toolResult: "3 notas creadas",
    reply: "Guardadas en «Vocabulario de inglés». Aparecerán en el repaso de mañana.",
    replyPlaceholder: "Responder…",
    notesTab: "Notas",
    templatesTab: "Plantillas y tarjetas",
    statisticsTab: "Estadísticas",
    review: "Repaso",
    newNote: "Nueva nota",
    answerHidden: "Respuesta oculta",
    revealAnswer: "Revelar respuesta",
    ratings: ["Otra vez", "Difícil", "Bueno", "Fácil"],
    intervals: ["1 min", "6 h", "3 días", "2 sem."],
  },
  az: {
    notebaseName: "İngilis sözləri",
    notebaseLabel: "Notebase",
    wordField: "Söz",
    meaningField: "Məna",
    meanings: {
      abandon: "imtina etmək",
      habitat: "yaşayış mühiti",
      decline: "azalmaq",
      sustainable: "davamlı",
    },
    habitatAnswer: "yaşayış mühiti; təbii mühit",
    template: "Söz → Məna",
    articleMeta: "İngiliscə məqalə · 4 səhifə",
    request: "Bu məqalədəki çətin sözləri Read Frog-a saxla",
    productName: "Read Frog",
    toolResult: "3 qeyd yaradıldı",
    reply: "“İngilis sözləri”nə saxladım. Sabahkı təkrarda qarşına çıxacaq.",
    replyPlaceholder: "Cavab yaz…",
    ...WEBSITE_EN,
  },
}

/** The scene in the reader's language, as the input translation preview picks its conversation. */
export function useNotebaseScene(): NotebaseScene {
  const { targetCode } = useAtomValue(configFieldsAtomMap.language)
  return NOTEBASE_SCENES[contentLocaleFor(targetCode)]
}
