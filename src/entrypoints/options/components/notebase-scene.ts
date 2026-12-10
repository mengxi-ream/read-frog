import type { SupportedUiLocale } from "@/utils/i18n/locales"
import { getUiLocale } from "@/utils/i18n"

/**
 * The words in the previews of the Notebase and Connect AI assistants pages: a student saves the
 * hard words of an article about polar bears, and later reviews them. The words stay in the
 * article's language, English, or French for an English UI (see preview-passage.ts); what explains
 * them is in the UI's language. The website's own labels (tabs, buttons, ratings) are the website's
 * wording in that language (apps/www/messages in the monorepo); the website has no Azerbaijani, so
 * its English stands in.
 */
export interface NotebaseScene {
  /** The notebase the words are saved to. */
  notebaseName: string
  /** What Read Frog calls a notebase. */
  notebaseLabel: string
  wordField: string
  meaningField: string
  /** The notes, the first saved before; the AI client adds the other three. */
  notes: readonly [Note, Note, Note, Note]
  /** One of the notes as a review card shows it. */
  card: ReviewCard
  /** The card template's name, as the review card's tag shows it. */
  template: string

  /** The AI client's chat: the article sent to it, the request, the tool call and the reply. */
  articleName: string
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

interface Note {
  term: string
  meaning: string
}

interface ReviewCard {
  term: string
  /** The sentence the word was saved from, split where the word goes. */
  sentence: [before: string, after: string]
  phonetic: string
  partOfSpeech: string
  level: string
  /** A little fuller than the note's meaning. */
  answer: string
}

/** The notes and card of an English article, explained in the UI's language. */
function englishWords(
  meanings: Record<"abandon" | "habitat" | "decline" | "sustainable", string>,
  habitatAnswer: string,
): Pick<NotebaseScene, "notes" | "card" | "articleName"> {
  return {
    notes: [
      { term: "abandon", meaning: meanings.abandon },
      { term: "habitat", meaning: meanings.habitat },
      { term: "decline", meaning: meanings.decline },
      { term: "sustainable", meaning: meanings.sustainable },
    ],
    card: {
      term: "habitat",
      sentence: ["Polar bears are losing their ", "."],
      phonetic: "/ˈhæbɪtæt/",
      partOfSpeech: "noun",
      level: "B2",
      answer: habitatAnswer,
    },
    articleName: "Unit 5 Reading.pdf",
  }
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
    notebaseName: "French vocabulary",
    notebaseLabel: "Notebase",
    wordField: "Word",
    meaningField: "Meaning",
    notes: [
      { term: "abandonner", meaning: "to give up" },
      { term: "banquise", meaning: "sea ice" },
      { term: "diminuer", meaning: "to decrease" },
      { term: "durable", meaning: "sustainable" },
    ],
    card: {
      term: "banquise",
      sentence: ["Les ours polaires perdent leur ", "."],
      phonetic: "/bɑ̃.kiz/",
      partOfSpeech: "noun",
      level: "B2",
      answer: "sea ice; the frozen surface of the polar seas",
    },
    template: "Word → Meaning",
    articleName: "Unité 5 – Lecture.pdf",
    articleMeta: "French article · 4 pages",
    request: "Save the hard words in this article to Read Frog",
    productName: "Read Frog",
    toolResult: "Created 3 notes",
    reply: "Saved to “French vocabulary”. They’ll come up in tomorrow’s review.",
    replyPlaceholder: "Reply…",
    ...WEBSITE_EN,
  },
  "zh-CN": {
    notebaseName: "英语生词",
    notebaseLabel: "笔记库",
    wordField: "单词",
    meaningField: "释义",
    ...englishWords(
      {
        abandon: "放弃",
        habitat: "栖息地",
        decline: "减少；衰退",
        sustainable: "可持续的",
      },
      "栖息地；生活环境",
    ),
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
    ...englishWords(
      {
        abandon: "放棄",
        habitat: "棲息地",
        decline: "減少；衰退",
        sustainable: "可持續的",
      },
      "棲息地；生活環境",
    ),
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
    ...englishWords(
      {
        abandon: "あきらめる",
        habitat: "生息地",
        decline: "減少する",
        sustainable: "持続可能な",
      },
      "生息地；すみか",
    ),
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
    ...englishWords(
      {
        abandon: "포기하다",
        habitat: "서식지",
        decline: "감소하다",
        sustainable: "지속 가능한",
      },
      "서식지; 사는 곳",
    ),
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
    ...englishWords(
      {
        abandon: "бросить",
        habitat: "среда обитания",
        decline: "сокращаться",
        sustainable: "устойчивый",
      },
      "среда обитания; родные места",
    ),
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
    ...englishWords(
      {
        abandon: "vazgeçmek",
        habitat: "yaşam alanı",
        decline: "azalmak",
        sustainable: "sürdürülebilir",
      },
      "yaşam alanı; doğal ortam",
    ),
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
    ...englishWords(
      {
        abandon: "từ bỏ",
        habitat: "môi trường sống",
        decline: "suy giảm",
        sustainable: "bền vững",
      },
      "môi trường sống; nơi cư trú",
    ),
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
    ...englishWords(
      {
        abandon: "abandonar",
        habitat: "hábitat",
        decline: "disminuir",
        sustainable: "sostenible",
      },
      "hábitat; entorno natural",
    ),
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
    ...englishWords(
      {
        abandon: "imtina etmək",
        habitat: "yaşayış mühiti",
        decline: "azalmaq",
        sustainable: "davamlı",
      },
      "yaşayış mühiti; təbii mühit",
    ),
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

/** The scene for the UI language. */
export function getNotebaseScene(): NotebaseScene {
  return NOTEBASE_SCENES[getUiLocale()]
}
