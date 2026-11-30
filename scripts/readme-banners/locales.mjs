// Strings for each README language.
// ext: extension UI strings, read from the built extension (_locales/<ui>/messages.json).
// web: website UI strings, read from the monorepo (apps/www/messages/<www>.json).
// L: labels that only the banners use. T: text in the reader's language (translations, LLM output).
//
// To add a README language: add a META entry, an L entry and, for a new target language, a T entry.
import fs from "node:fs"
import path from "node:path"
import { EXT, WWW, requireFile } from "./config.mjs"

function extStrings(ui) {
  const file = requireFile(
    path.join(EXT, "_locales", ui.replace("-", "_"), "messages.json"),
    "Run `pnpm build` first, or set BANNER_EXTENSION_DIR.",
  )
  const messages = JSON.parse(fs.readFileSync(file, "utf8"))
  // The build flattens the YAML keys in src/locales with underscores.
  const pick = (key) => {
    const m = messages[key.replaceAll(".", "_")]
    if (!m) throw new Error(`No extension message ${key} for ${ui}`)
    return m.message
  }
  const t = "options.selectionToolbar.customActions.templates"
  return {
    bilingual: pick("options.translation.preference.translationMode.mode.bilingual"),
    translationOnly: pick("options.translation.preference.translationMode.mode.translationOnly"),
    subAuto: pick("options.videoSubtitles.preference.enable.mode.auto"),
    subManual: pick("options.videoSubtitles.preference.enable.mode.manual"),
    videoSubtitles: pick("options.apiProviders.featureProviders.features.videoSubtitles"),
    apiKey: pick("options.apiProviders.form.fields.apiKey"),
    settings: pick("options.sidebar.settings"),
    apiProviders: pick("options.apiProviders.title"),
    translation: pick("action.translation"),
    thinkingComplete: pick("thinking.complete"),
    annotationMode: pick("annotation.modeLabel"),
    dictionary: pick(`${t}.dictionary.name`),
    sentenceAnalysis: pick(`${t}.sentenceAnalysis.name`),
    improveWriting: pick(`${t}.improveWriting.name`),
    // The built-in actions name their output fields in the interface language.
    dictFields: Object.fromEntries(
      [
        "Term",
        "Phonetic",
        "PartOfSpeech",
        "Sentence",
        "SentenceTerm",
        "Definition",
        "SentenceTranslation",
        "MemoryTips",
        "Difficulty",
      ].map((k) => [k, pick(`${t}.dictionary.field${k}`)]),
    ),
    saFields: Object.fromEntries(
      ["Sentence", "Annotations", "Translation"].map((k) => [
        k,
        pick(`${t}.sentenceAnalysis.field${k}`),
      ]),
    ),
    iwFields: Object.fromEntries(
      ["Original", "Setting", "Annotations", "Improved", "Summary"].map((k) => [
        k,
        pick(`${t}.improveWriting.field${k}`),
      ]),
    ),
  }
}
function webStrings(www) {
  const file = requireFile(
    path.join(WWW, "messages", `${www}.json`),
    "Set WXT_MONOREPO_PATH to the monorepo root.",
  )
  const j = JSON.parse(fs.readFileSync(file, "utf8"))
  // Some locales keep a rating label lowercase in the messages; the banner shows it capitalised.
  const cap = (s) => s.charAt(0).toLocaleUpperCase(www) + s.slice(1)
  return {
    undo: j.notebase_review_undo,
    onPhone: j.notebase_review_on_phone,
    again: cap(j.notebase_review_again),
    hard: cap(j.notebase_review_hard),
    good: cap(j.notebase_review_good),
    easy: cap(j.notebase_review_easy),
    sideBySide: j.pdf_translations_output_bilingual,
    pdfTranslationOnly: j.pdf_translations_output_translated,
    download: j.pdf_translations_download,
    pdfTranslation: j.pdf_translation_page_title,
    ebooks: j.ebooks_title,
    toc: j.ebooks_reader_toc_label,
    clozeHint: j.notebase_card_cloze_hint,
  }
}

/* ---------- text in the reader's language ---------- */
const T = {}
T["zh-Hans"] = {
  sans: "'PingFang SC'",
  serif: "'Songti SC'",
  tgtName: "简体中文",
  article: {
    title: "慢读的安静力量",
    s: [
      "当我们放慢脚步，文字不再是障碍，而成了可以造访的地方。",
      "你学会的每一种语言，都会为你打开另一扇门，门后是另一种看世界的方式。",
      "慢读并不低效。它让你注意到句子的节奏，以及没有说出口的东西。",
    ],
    extra: "读得慢一点，记得就牢一点。",
  },
  ctx: { wrong: ["到中午，", "银行", "里挤满了人。"], right: ["到中午，", "河岸", "上挤满了人。"] },
  sub: { def: "n. 旅程；旅行", line: "每一段伟大的旅程，都始于一小步。" },
  pdf: {
    title: "小型语言模型的缩放定律",
    abs: "摘要",
    absText:
      "我们研究了参数量在 1.25 亿到 13 亿之间的语言模型，发现损失随模型规模按幂律下降，并给出在固定算力下选择模型大小的方法。",
    sec: "1  引言",
    secText: "更大的模型通常表现更好，但小模型的规律仍不清楚。",
    fig: "图 1：训练损失",
  },
  epub: [
    "举世公认有这样一条真理：一个家境富裕的单身男子，总想娶一位太太。",
    "这样的人初到一个地方，不管他本人有何感受和想法，这条真理早已深深扎根在周围人家的心里……",
  ],
  gloss: { serene: "宁静的", hauling: "拖拉", "faint aroma": "淡淡的香气", drifted: "飘来" },
  dictE: {
    pos: "形容词",
    def: "短暂的；转瞬即逝的",
    tr: "网络上的名气往往转瞬即逝，下一次刷新前就消失了。",
    tips: "词源：希腊语 epi-（在…期间）+ hēmera（一天）→ 只存在一天的\n联想：蜉蝣目的学名 Ephemeroptera，朝生暮死",
  },
  dictA: {
    pos: "动词",
    def: "公认；承认（某事属实）",
    tips: "构词：ac-（加强）+ knowledge（知道）→ 大家都知道并且承认\n搭配：be widely acknowledged as… 被普遍认为是…",
  },
  sentence: "直到雾散了，我们才看清自己已经爬了多高。",
  improve: {
    setting: "随意 · 读书笔记",
    notes: [
      ["时态", "yesterday 表示过去，用一般过去时 went"],
      ["时态一致", "and 连接的两个动作都发生在昨天"],
      ["复数", "three 后面的可数名词要用复数"],
      ["搭配", "very much 不修饰形容词，母语者会说 really interesting"],
    ],
    summary: "意思清楚，主要注意过去时和名词复数。",
  },
}
T["zh-Hant"] = {
  sans: "'PingFang TC'",
  serif: "'Songti TC'",
  tgtName: "繁體中文",
  article: {
    title: "慢讀的安靜力量",
    s: [
      "當我們放慢腳步，文字不再是障礙，而成了可以造訪的地方。",
      "你學會的每一種語言，都會為你打開另一扇門，門後是另一種看世界的方式。",
      "慢讀並不低效。它讓你注意到句子的節奏，以及沒有說出口的東西。",
    ],
    extra: "讀得慢一點，記得就牢一點。",
  },
  ctx: {
    wrong: ["到了中午，", "銀行", "裡擠滿了人。"],
    right: ["到了中午，", "河岸", "上擠滿了人。"],
  },
  sub: { def: "n. 旅程；旅行", line: "每一段偉大的旅程，都始於一小步。" },
  pdf: {
    title: "小型語言模型的縮放定律",
    abs: "摘要",
    absText:
      "我們研究了參數量在 1.25 億到 13 億之間的語言模型，發現損失隨模型規模按冪律下降，並提出在固定算力下選擇模型大小的方法。",
    sec: "1  引言",
    secText: "更大的模型通常表現更好，但小模型的規律仍不清楚。",
    fig: "圖 1：訓練損失",
  },
  epub: [
    "舉世公認有這樣一條真理：一個家境富裕的單身男子，總想娶一位太太。",
    "這樣的人初到一個地方，不管他本人有何感受和想法，這條真理早已深深紮根在周圍人家的心裡……",
  ],
  gloss: { serene: "寧靜的", hauling: "拖拉", "faint aroma": "淡淡的香氣", drifted: "飄來" },
  dictE: {
    pos: "形容詞",
    def: "短暫的；轉瞬即逝的",
    tr: "網路上的名氣往往轉瞬即逝，下一次滑動前就消失了。",
    tips: "字源：希臘語 epi-（在…期間）+ hēmera（一天）→ 只存在一天的\n聯想：蜉蝣目的學名 Ephemeroptera，朝生暮死",
  },
  dictA: {
    pos: "動詞",
    def: "公認；承認（某事屬實）",
    tips: "構詞：ac-（加強）+ knowledge（知道）→ 大家都知道並且承認\n搭配：be widely acknowledged as… 被普遍認為是…",
  },
  sentence: "直到霧散了，我們才看清自己已經爬了多高。",
  improve: {
    setting: "隨意 · 讀書筆記",
    notes: [
      ["時態", "yesterday 表示過去，用簡單過去式 went"],
      ["時態一致", "and 連接的兩個動作都發生在昨天"],
      ["複數", "three 後面的可數名詞要用複數"],
      ["搭配", "very much 不修飾形容詞，母語者會說 really interesting"],
    ],
    summary: "意思清楚，主要注意過去式和名詞複數。",
  },
}
T.ja = {
  sans: "'Hiragino Sans'",
  serif: "'Hiragino Mincho ProN'",
  tgtName: "日本語",
  article: {
    title: "ゆっくり読むことの静かな力",
    s: [
      "ゆっくり進むと、言葉は障害ではなくなり、訪ねていける場所になる。",
      "新しい言語を学ぶたびに、もう一つの扉が開き、その向こうには別の世界の見方がある。",
      "ゆっくり読むことは非効率ではない。文のリズムや、語られずに残されたものに気づかせてくれる。",
    ],
    extra: "少しゆっくり読めば、少ししっかり覚えられる。",
  },
  ctx: {
    wrong: ["昼には", "銀行", "が人でいっぱいだった。"],
    right: ["昼には", "川岸", "が人でいっぱいだった。"],
  },
  sub: { def: "名詞　旅、旅路", line: "どんな偉大な旅も、最初の一歩から始まる。" },
  pdf: {
    title: "小規模言語モデルのスケーリング則",
    abs: "概要",
    absText:
      "パラメータ数 1.25 億から 13 億の言語モデルを調べ、損失がモデル規模のべき乗則に従って下がることを示す。また、計算予算が決まっているときのモデルサイズの選び方を示す。",
    sec: "1  はじめに",
    secText:
      "大きなモデルほど性能が高い傾向があるが、小さなモデルのスケーリングはまだよくわかっていない。",
    fig: "図 1：学習損失",
  },
  epub: [
    "財産のある独身の男性なら、きっと妻を欲しがっているにちがいない。これは世間で広く認められた真理である。",
    "そういう男性が初めて近所に越してきたとき、本人の気持ちや考えがほとんど知られていなくても、この真理は周りの家々の心にしっかり根づいているので……",
  ],
  gloss: {
    serene: "穏やかな",
    hauling: "引き上げていた",
    "faint aroma": "ほのかな香り",
    drifted: "漂ってきた",
  },
  dictE: {
    pos: "形容詞",
    def: "つかの間の；はかない",
    tr: "ネット上の名声はたいていはかなく、次にスクロールする前に消えてしまう。",
    tips: "語源：ギリシャ語 epi-（～の間）+ hēmera（一日）→ 一日だけのもの\n連想：カゲロウ目の学名 Ephemeroptera、朝に生まれ夕べに死ぬ",
  },
  dictA: {
    pos: "動詞",
    def: "（事実として）認める；公認する",
    tips: "語の構成：ac-（強調）+ knowledge（知る）→ 皆が知っていて認める\nコロケーション：be widely acknowledged as… ～として広く認められている",
  },
  sentence: "霧が晴れて初めて、私たちはどれほど高く登ってきたかがわかった。",
  improve: {
    setting: "カジュアル · 読書メモ",
    notes: [
      ["時制", "yesterday は過去を表すので、過去形 went を使う"],
      ["時制の一致", "and でつながる二つの動作はどちらも昨日のこと"],
      ["複数形", "three の後の可算名詞は複数形にする"],
      ["コロケーション", "very much は形容詞を修飾しない。ネイティブは really interesting と言う"],
    ],
    summary: "意味はよく伝わる。過去形と名詞の複数形に気をつけよう。",
  },
}
T.ko = {
  sans: "'Apple SD Gothic Neo'",
  serif: "'AppleMyungjo'",
  tgtName: "한국어",
  article: {
    title: "천천히 읽기의 조용한 힘",
    s: [
      "속도를 늦추면 단어는 더 이상 장애물이 아니라 찾아갈 수 있는 장소가 된다.",
      "새로운 언어를 배울 때마다 또 하나의 문이 열리고, 그 너머에는 세상을 보는 또 다른 방식이 있다.",
      "천천히 읽는 것은 비효율적이지 않다. 문장의 리듬과 말하지 않은 것을 알아차리게 해 준다.",
    ],
    extra: "조금 천천히 읽으면, 조금 더 오래 기억한다.",
  },
  ctx: {
    wrong: ["정오가 되자 ", "은행", "은 사람들로 꽉 찼다."],
    right: ["정오가 되자 ", "강둑", "은 사람들로 꽉 찼다."],
  },
  sub: { def: "명사 · 여행, 여정", line: "모든 위대한 여정은 한 걸음에서 시작된다." },
  pdf: {
    title: "소형 언어 모델의 스케일링 법칙",
    abs: "초록",
    absText:
      "파라미터 1억 2,500만~13억 개의 언어 모델을 연구한 결과, 손실이 모델 크기의 거듭제곱 법칙에 따라 줄어듦을 확인했다. 정해진 연산 예산에서 모델 크기를 고르는 방법도 제시한다.",
    sec: "1  서론",
    secText:
      "모델이 클수록 대체로 성능이 좋지만, 작은 모델이 어떻게 확장되는지는 아직 분명하지 않다.",
    fig: "그림 1: 학습 손실",
  },
  epub: [
    "재산깨나 있는 독신 남자에게 아내가 꼭 필요하다는 것은 누구나 인정하는 진리다.",
    "그런 남자가 이웃에 처음 이사 오면, 그의 감정이나 생각을 아무도 잘 모르더라도 이 진리는 주변 가족들의 마음속에 이미 단단히 자리 잡고 있어서……",
  ],
  gloss: {
    serene: "고요한",
    hauling: "끌어올리던",
    "faint aroma": "은은한 향기",
    drifted: "풍겨 왔다",
  },
  dictE: {
    pos: "형용사",
    def: "덧없는; 순식간에 사라지는",
    tr: "인터넷에서의 명성은 대개 덧없어서, 다음 스크롤 전에 사라진다.",
    tips: "어원: 그리스어 epi-(~동안) + hēmera(하루) → 하루만 존재하는\n연상: 하루살이목의 학명 Ephemeroptera, 아침에 태어나 저녁에 죽는다",
  },
  dictA: {
    pos: "동사",
    def: "(사실로) 인정하다; 공인하다",
    tips: "단어 구성: ac-(강조) + knowledge(알다) → 모두가 알고 인정하다\n연어: be widely acknowledged as… ~로 널리 인정받다",
  },
  sentence: "안개가 걷히고 나서야 우리는 얼마나 높이 올라왔는지 알게 되었다.",
  improve: {
    setting: "편한 글 · 독서 메모",
    notes: [
      ["시제", "yesterday는 과거를 나타내므로 과거형 went를 쓴다"],
      ["시제 일치", "and로 연결된 두 동작 모두 어제 일어난 일이다"],
      ["복수형", "three 뒤의 가산 명사는 복수형으로 쓴다"],
      ["연어", "very much는 형용사를 꾸미지 않는다. 원어민은 really interesting이라고 한다"],
    ],
    summary: "뜻은 잘 전달된다. 과거형과 명사의 복수형에 주의하자.",
  },
}
T.es = {
  tgtName: "Español",
  article: {
    title: "El poder silencioso de leer despacio",
    s: [
      "Cuando bajamos el ritmo, las palabras dejan de ser obstáculos y se convierten en lugares que podemos visitar.",
      "Cada idioma que aprendes abre otra puerta y, detrás de ella, otra forma de ver el mundo.",
      "Leer despacio no es ineficiente. Te deja notar el ritmo y lo que queda sin decir.",
    ],
    extra: "Lee un poco más despacio y recordarás un poco mejor.",
  },
  ctx: {
    wrong: ["Al mediodía, el ", "banco", " estaba lleno."],
    right: ["Al mediodía, la ", "orilla", " estaba llena."],
  },
  sub: { def: "s. viaje; trayecto", line: "Todo gran viaje empieza con un solo paso." },
  pdf: {
    title: "Leyes de escala en modelos pequeños",
    abs: "Resumen",
    absText:
      "Estudiamos modelos de lenguaje de 125 M a 1300 M de parámetros y vemos que la pérdida baja como una ley de potencia del tamaño. Mostramos cómo elegir el tamaño con un presupuesto de cómputo fijo.",
    sec: "1  Introducción",
    secText:
      "Los modelos grandes suelen rendir mejor, pero no está claro cómo escalan los pequeños.",
    fig: "Figura 1: Pérdida de entrenamiento",
  },
  epub: [
    "Es una verdad universalmente aceptada que un hombre soltero, dueño de una buena fortuna, necesita una esposa.",
    "Por poco que se sepa de los sentimientos u opiniones de un hombre así cuando llega a un vecindario, esta verdad está tan arraigada en las familias de alrededor…",
  ],
  gloss: {
    serene: "sereno",
    hauling: "arrastraban",
    "faint aroma": "tenue aroma",
    drifted: "llegaba",
  },
  dictE: {
    pos: "adjetivo",
    def: "efímero; que dura muy poco",
    tr: "La fama en internet suele ser efímera: desaparece antes del siguiente scroll.",
    tips: "Etimología: griego epi- (durante) + hēmera (día) → que dura un día\nAsociación: las efímeras (Ephemeroptera) viven apenas un día",
  },
  dictA: {
    pos: "verbo",
    def: "reconocer; admitir (que algo es cierto)",
    tips: "Formación: ac- (refuerzo) + knowledge (saber) → todos lo saben y lo admiten\nColocación: be widely acknowledged as… ser ampliamente reconocido como…",
  },
  sentence: "Solo cuando se levantó la niebla vimos lo alto que habíamos subido.",
  improve: {
    setting: "Informal · notas de lectura",
    notes: [
      ["Tiempo verbal", "yesterday indica pasado: usa el pasado simple went"],
      ["Concordancia", "las dos acciones unidas por and ocurrieron ayer"],
      ["Plural", "tras three, el sustantivo contable va en plural"],
      ["Colocación", "very much no modifica adjetivos; un nativo diría really interesting"],
    ],
    summary: "Se entiende bien; cuida el pasado simple y el plural de los sustantivos.",
  },
}
T.ru = {
  tgtName: "Русский",
  article: {
    title: "Тихая сила медленного чтения",
    s: [
      "Когда мы замедляемся, слова перестают быть препятствиями и становятся местами, куда можно прийти.",
      "Каждый выученный язык открывает ещё одну дверь, а за ней — другой взгляд на мир.",
      "Медленное чтение не значит неэффективное. Оно помогает услышать ритм и то, что осталось несказанным.",
    ],
    extra: "Читайте чуть медленнее — и запомните чуть лучше.",
  },
  ctx: {
    wrong: ["К полудню ", "банк", " был забит людьми."],
    right: ["К полудню ", "берег", " был забит людьми."],
  },
  sub: {
    def: "сущ. путешествие; путь",
    line: "Любое великое путешествие начинается с первого шага.",
  },
  pdf: {
    title: "Масштабирование малых языковых моделей",
    abs: "Аннотация",
    absText:
      "Мы изучаем языковые модели от 125 млн до 1,3 млрд параметров и показываем, что потери убывают по степенному закону от размера модели. Объясняем, как выбрать размер модели при фиксированном бюджете вычислений.",
    sec: "1  Введение",
    secText: "Крупные модели обычно работают лучше, но как масштабируются малые, пока неясно.",
    fig: "Рис. 1: Потери при обучении",
  },
  epub: [
    "Всем известна истина: одинокий мужчина с хорошим состоянием непременно нуждается в жене.",
    "Как бы мало ни знали о чувствах и взглядах такого человека, когда он впервые появляется по соседству, эта истина так прочно засела в умах окрестных семейств…",
  ],
  gloss: {
    serene: "безмятежный",
    hauling: "тащили",
    "faint aroma": "лёгкий аромат",
    drifted: "доносился",
  },
  dictE: {
    pos: "прилагательное",
    def: "мимолётный; недолговечный",
    tr: "Слава в интернете обычно мимолётна и исчезает до следующей прокрутки.",
    tips: "Этимология: греч. epi- (в течение) + hēmera (день) → существующий один день\nАссоциация: подёнки (Ephemeroptera) живут всего один день",
  },
  dictA: {
    pos: "глагол",
    def: "признавать (что что-то верно)",
    tips: "Состав слова: ac- (усиление) + knowledge (знание) → все знают и признают\nСочетание: be widely acknowledged as… быть широко признанным как…",
  },
  sentence: "Лишь когда туман рассеялся, мы увидели, как высоко забрались.",
  improve: {
    setting: "Неформально · заметки о прочитанном",
    notes: [
      ["Время", "yesterday указывает на прошлое: нужно простое прошедшее went"],
      ["Согласование времён", "оба действия, связанные and, произошли вчера"],
      ["Мн. число", "после three исчисляемое существительное ставится во множественном числе"],
      [
        "Сочетаемость",
        "very much не употребляется с прилагательными; носитель скажет really interesting",
      ],
    ],
    summary: "Смысл понятен; следите за прошедшим временем и множественным числом существительных.",
  },
}
T.tr = {
  tgtName: "Türkçe",
  article: {
    title: "Yavaş okumanın sessiz gücü",
    s: [
      "Yavaşladığımızda kelimeler engel olmaktan çıkar, ziyaret edebileceğimiz yerlere dönüşür.",
      "Öğrendiğin her dil yeni bir kapı açar; o kapının ardında dünyaya bakmanın başka bir yolu vardır.",
      "Yavaş okumak verimsiz değildir. Cümlelerin ritmini ve söylenmeden bırakılanı fark etmeni sağlar.",
    ],
    extra: "Biraz yavaş oku, biraz daha iyi hatırla.",
  },
  ctx: {
    wrong: ["Öğlene doğru ", "banka", " tıklım tıklımdı."],
    right: ["Öğlene doğru ", "nehir kıyısı", " tıklım tıklımdı."],
  },
  sub: { def: "isim · yolculuk, seyahat", line: "Her büyük yolculuk tek bir adımla başlar." },
  pdf: {
    title: "Küçük dil modellerinde ölçekleme",
    abs: "Özet",
    absText:
      "125 milyon ile 1,3 milyar parametre arasındaki dil modellerini inceliyor ve kaybın model boyutuyla bir kuvvet yasasına göre düştüğünü gösteriyoruz. Sabit bir hesaplama bütçesinde model boyutunun nasıl seçileceğini açıklıyoruz.",
    sec: "1  Giriş",
    secText:
      "Büyük modeller genellikle daha iyi sonuç verir, ancak küçük modellerin nasıl ölçeklendiği belirsizdir.",
    fig: "Şekil 1: Eğitim kaybı",
  },
  epub: [
    "Serveti yerinde bekâr bir erkeğin bir eşe ihtiyacı olduğu, herkesçe kabul edilen bir gerçektir.",
    "Böyle bir adamın bir mahalleye ilk geldiğinde duyguları ya da görüşleri ne kadar az bilinirse bilinsin, bu gerçek çevredeki ailelerin zihnine öyle yerleşmiştir ki…",
  ],
  gloss: {
    serene: "sakin",
    hauling: "çekiyorlardı",
    "faint aroma": "hafif koku",
    drifted: "yayılıyordu",
  },
  dictE: {
    pos: "sıfat",
    def: "geçici; kısa ömürlü",
    tr: "İnternetteki şöhret çoğu zaman geçicidir; bir sonraki kaydırmadan önce kaybolur.",
    tips: "Köken: Yunanca epi- (süresince) + hēmera (gün) → yalnızca bir gün süren\nÇağrışım: mayıs sinekleri (Ephemeroptera) yalnızca bir gün yaşar",
  },
  dictA: {
    pos: "fiil",
    def: "kabul etmek; (bir şeyin doğruluğunu) onaylamak",
    tips: "Sözcük yapısı: ac- (pekiştirme) + knowledge (bilmek) → herkesin bilip kabul ettiği\nEşdizim: be widely acknowledged as… geniş çapta … olarak kabul edilmek",
  },
  sentence: "Sis ancak kalktığında ne kadar yükseğe tırmandığımızı gördük.",
  improve: {
    setting: "Gündelik · okuma notu",
    notes: [
      ["Zaman", "yesterday geçmişi gösterir: geçmiş zaman went kullanılır"],
      ["Zaman uyumu", "and ile bağlanan iki eylem de dün oldu"],
      ["Çoğul", "three'den sonra sayılabilen isim çoğul olur"],
      [
        "Eşdizim",
        "very much sıfatları nitelemez; anadili İngilizce olan biri really interesting der",
      ],
    ],
    summary: "Anlam açık; geçmiş zamana ve isimlerin çoğul hâline dikkat et.",
  },
}
T.vi = {
  tgtName: "Tiếng Việt",
  article: {
    title: "Sức mạnh lặng lẽ của việc đọc chậm",
    s: [
      "Khi ta chậm lại, chữ nghĩa không còn là chướng ngại mà trở thành những nơi ta có thể ghé thăm.",
      "Mỗi ngôn ngữ bạn học mở ra một cánh cửa mới, và sau cánh cửa ấy là một cách nhìn khác về thế giới.",
      "Đọc chậm không phải là kém hiệu quả. Nó giúp bạn nhận ra nhịp điệu của câu và những điều không được nói ra.",
    ],
    extra: "Đọc chậm một chút, nhớ lâu hơn một chút.",
  },
  ctx: {
    wrong: ["Đến trưa, ", "ngân hàng", " đã chật kín người."],
    right: ["Đến trưa, ", "bờ sông", " đã chật kín người."],
  },
  sub: {
    def: "danh từ · hành trình, chuyến đi",
    line: "Hành trình vĩ đại nào cũng bắt đầu từ một bước chân.",
  },
  pdf: {
    title: "Quy luật mở rộng của mô hình ngôn ngữ nhỏ",
    abs: "Tóm tắt",
    absText:
      "Chúng tôi nghiên cứu các mô hình ngôn ngữ từ 125 triệu đến 1,3 tỷ tham số và thấy mức mất mát giảm theo luật lũy thừa của kích thước mô hình. Chúng tôi chỉ ra cách chọn kích thước mô hình với ngân sách tính toán cố định.",
    sec: "1  Giới thiệu",
    secText:
      "Mô hình lớn thường cho kết quả tốt hơn, nhưng quy luật mở rộng của mô hình nhỏ vẫn chưa rõ.",
    fig: "Hình 1: Mất mát khi huấn luyện",
  },
  epub: [
    "Ai cũng thừa nhận một chân lý rằng một người đàn ông độc thân có gia sản lớn hẳn là đang cần một người vợ.",
    "Dù người ta biết rất ít về cảm nghĩ hay quan điểm của một người như thế khi anh ta mới đến một vùng, chân lý ấy đã ăn sâu vào tâm trí các gia đình quanh đó…",
  ],
  gloss: {
    serene: "yên bình",
    hauling: "kéo",
    "faint aroma": "hương thoang thoảng",
    drifted: "lan tỏa",
  },
  dictE: {
    pos: "tính từ",
    def: "phù du; chóng tàn",
    tr: "Danh tiếng trên mạng thường chóng tàn, biến mất trước cả lần cuộn tiếp theo.",
    tips: "Từ nguyên: tiếng Hy Lạp epi- (trong khoảng) + hēmera (ngày) → chỉ tồn tại một ngày\nLiên tưởng: con phù du (Ephemeroptera) chỉ sống một ngày",
  },
  dictA: {
    pos: "động từ",
    def: "thừa nhận; công nhận (điều gì là đúng)",
    tips: "Cấu tạo từ: ac- (nhấn mạnh) + knowledge (biết) → ai cũng biết và thừa nhận\nCụm từ: be widely acknowledged as… được công nhận rộng rãi là…",
  },
  sentence: "Chỉ khi sương mù tan, chúng tôi mới thấy mình đã leo cao đến đâu.",
  improve: {
    setting: "Thân mật · ghi chú đọc sách",
    notes: [
      ["Thì", "yesterday chỉ quá khứ: dùng thì quá khứ đơn went"],
      ["Hòa hợp thì", "hai hành động nối bằng and đều xảy ra hôm qua"],
      ["Số nhiều", "sau three, danh từ đếm được phải ở dạng số nhiều"],
      [
        "Kết hợp từ",
        "very much không bổ nghĩa cho tính từ; người bản ngữ sẽ nói really interesting",
      ],
    ],
    summary: "Ý rõ ràng; chú ý thì quá khứ đơn và dạng số nhiều của danh từ.",
  },
}

/* ---------- banner-only labels in the README's language ---------- */
const L = {
  en: {
    noCtx: "WITHOUT CONTEXT",
    withCtx: "WITH PAGE CONTEXT",
    text: "Text",
    page: "PAGE",
    title: "TITLE",
    summary: "SUMMARY",
    voices: "Voices",
    voicesMeta: "300+ voices · 70+ languages",
    search: "Search providers…",
    builtInAi: "Built-in AI",
    ready: "Ready to use",
    connected: "Connected",
    free: "Free",
    local: "Local",
  },
  "zh-CN": {
    noCtx: "无上下文",
    withCtx: "带上网页上下文",
    text: "原文",
    page: "网页",
    title: "标题",
    summary: "摘要",
    voices: "语音",
    voicesMeta: "300+ 种语音 · 70+ 种语言",
    search: "搜索提供商…",
    builtInAi: "内置 AI",
    ready: "开箱即用",
    connected: "已连接",
    free: "免费",
    local: "本地",
  },
  "zh-TW": {
    noCtx: "無上下文",
    withCtx: "加上網頁上下文",
    text: "原文",
    page: "網頁",
    title: "標題",
    summary: "摘要",
    voices: "語音",
    voicesMeta: "300+ 種語音 · 70+ 種語言",
    search: "搜尋提供者…",
    builtInAi: "內建 AI",
    ready: "開箱即用",
    connected: "已連線",
    free: "免費",
    local: "本機",
  },
  ja: {
    noCtx: "文脈なし",
    withCtx: "ページの文脈あり",
    text: "原文",
    page: "ページ",
    title: "タイトル",
    summary: "要約",
    voices: "ボイス",
    voicesMeta: "300+ ボイス · 70+ 言語",
    search: "プロバイダーを検索…",
    builtInAi: "組み込み AI",
    ready: "すぐに使える",
    connected: "接続済み",
    free: "無料",
    local: "ローカル",
  },
  ko: {
    noCtx: "문맥 없음",
    withCtx: "페이지 문맥 포함",
    text: "원문",
    page: "페이지",
    title: "제목",
    summary: "요약",
    voices: "음성",
    voicesMeta: "300개 이상의 음성 · 70개 이상의 언어",
    search: "제공업체 검색…",
    builtInAi: "내장 AI",
    ready: "바로 사용 가능",
    connected: "연결됨",
    free: "무료",
    local: "로컬",
  },
  es: {
    noCtx: "SIN CONTEXTO",
    withCtx: "CON EL CONTEXTO DE LA PÁGINA",
    text: "Texto",
    page: "PÁGINA",
    title: "TÍTULO",
    summary: "RESUMEN",
    voices: "Voces",
    voicesMeta: "300+ voces · 70+ idiomas",
    search: "Buscar proveedores…",
    builtInAi: "IA integrada",
    ready: "Lista para usar",
    connected: "Conectado",
    free: "Gratis",
    local: "Local",
  },
  ru: {
    noCtx: "БЕЗ КОНТЕКСТА",
    withCtx: "С КОНТЕКСТОМ СТРАНИЦЫ",
    text: "Текст",
    page: "СТРАНИЦА",
    title: "ЗАГОЛОВОК",
    summary: "КРАТКО",
    voices: "Голоса",
    voicesMeta: "300+ голосов · 70+ языков",
    search: "Поиск провайдеров…",
    builtInAi: "Встроенный ИИ",
    ready: "Готов к работе",
    connected: "Подключено",
    free: "Бесплатно",
    local: "Локально",
  },
  tr: {
    noCtx: "BAĞLAM YOK",
    withCtx: "SAYFA BAĞLAMIYLA",
    text: "Metin",
    page: "SAYFA",
    title: "BAŞLIK",
    summary: "ÖZET",
    voices: "Sesler",
    voicesMeta: "300+ ses · 70+ dil",
    search: "Sağlayıcı ara…",
    builtInAi: "Yerleşik AI",
    ready: "Kullanıma hazır",
    connected: "Bağlı",
    free: "Ücretsiz",
    local: "Yerel",
  },
  vi: {
    noCtx: "KHÔNG CÓ NGỮ CẢNH",
    withCtx: "CÓ NGỮ CẢNH TRANG",
    text: "Văn bản",
    page: "TRANG",
    title: "TIÊU ĐỀ",
    summary: "TÓM TẮT",
    voices: "Giọng đọc",
    voicesMeta: "300+ giọng · 70+ ngôn ngữ",
    search: "Tìm nhà cung cấp…",
    builtInAi: "AI tích hợp",
    ready: "Sẵn sàng dùng",
    connected: "Đã kết nối",
    free: "Miễn phí",
    local: "Cục bộ",
  },
}

// README language (readmes/README.<id>.md; "en" is the root README.md) →
//   ui: extension interface language (src/locales/<ui>.yml)
//   target: the language the page is translated into (a key of T)
//   www: website messages file (apps/www/messages/<www>.json)
//   lang: html lang, also the locale for Intl formatting
// The English README shows translations into Simplified Chinese.
const META = {
  en: { ui: "en", target: "zh-Hans", www: "en", lang: "en" },
  "zh-CN": { ui: "zh-CN", target: "zh-Hans", www: "zh", lang: "zh-CN" },
  "zh-TW": { ui: "zh-TW", target: "zh-Hant", www: "zh-TW", lang: "zh-TW" },
  ja: { ui: "ja", target: "ja", www: "ja", lang: "ja" },
  ko: { ui: "ko", target: "ko", www: "ko", lang: "ko" },
  es: { ui: "es", target: "es", www: "es", lang: "es" },
  ru: { ui: "ru", target: "ru", www: "ru", lang: "ru" },
  tr: { ui: "tr", target: "tr", www: "tr", lang: "tr" },
  vi: { ui: "vi", target: "vi", www: "vi", lang: "vi" },
}
export const LOCALES = Object.keys(META)

export function locale(id) {
  const m = META[id]
  if (!m) throw new Error(`Unknown locale ${id}. Known: ${LOCALES.join(", ")}`)
  const t = T[m.target]
  return {
    id,
    ...m,
    ext: extStrings(m.ui),
    web: webStrings(m.www),
    L: L[id],
    T: { sans: "", serif: "", ...t, dictA: { ...t.dictA, tr: t.epub[0] } },
  }
}
