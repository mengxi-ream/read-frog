import type { MangaBlock } from "@read-frog/api-contract"
import type { TypesetLayout } from "../typeset"
import { describe, expect, it } from "vitest"
import {
  columnCells,
  fitHorizontal,
  fitVertical,
  lineTokens,
  typesetBlock,
  typesetBlocks,
  wrapHorizontal,
  writesInColumns,
} from "../typeset"

/** A font where a CJK character is a square and anything else half of one. */
function measure(text: string, size: number) {
  let width = 0
  for (const char of text) width += /[　-鿿＀-￯]/u.test(char) ? size : size / 2
  return width
}

const NO_LINE_START = "，。！？、：；…）」』》”,.!?:;)"

function block(overrides: Partial<MangaBlock>): MangaBlock {
  return {
    id: 0,
    box: [100, 100, 200, 160],
    angle: 0,
    vertical: false,
    lineCount: 2,
    bubble: null,
    textColor: "black",
    outline: false,
    text: "Hello",
    ...overrides,
  }
}

/** The words of a text, without the spaces between them. */
function wordsOf(text: string) {
  return text.split(/\s+/).filter(Boolean)
}

describe("line breaking", () => {
  it("breaks Chinese between any two characters, keeping punctuation with the one before", () => {
    expect(lineTokens("你好，世界。")).toEqual(["你", "好，", "世", "界。"])
  })

  it("breaks English between words", () => {
    expect(lineTokens("Wait, what?! No way.")).toEqual(["Wait, ", "what?! ", "No ", "way."])
  })

  it("breaks after a hyphen or an ellipsis inside a word, but not inside a number", () => {
    expect(lineTokens("Lightning-fast...right? In 2026-12.")).toEqual([
      "Lightning-",
      "fast...",
      "right? ",
      "In ",
      "2026-12.",
    ])
    expect(lineTokens("...This")).toEqual(["...This"])
  })

  it("breaks after Chinese punctuation between two names in Latin letters", () => {
    expect(lineTokens("感谢Kissan、Youmiko，你们")).toEqual([
      "感",
      "谢",
      "Kissan、",
      "Youmiko，",
      "你",
      "们",
    ])
  })

  it("breaks Thai between its words, which have no spaces", () => {
    const text = "ผู้ปกครองจะวางแผน…"
    const tokens = lineTokens(text)
    expect(tokens.join("")).toBe(text)
    expect(tokens.length).toBeGreaterThan(2)
    expect(tokens.at(-1)).toMatch(/แผน…$/)
  })

  it("never ends a line with a quote or a bracket that opens, or starts one with one that closes", () => {
    for (const text of [
      "他说「你好」（『真的』），",
      "说“很好吃”吧（笑）",
      "그는 “안녕”이라고 했다",
    ]) {
      for (let width = 40; width <= 70; width += 5) {
        const { lines } = wrapHorizontal(lineTokens(text), 10, width, measure)
        expect(lines.join("").replaceAll(" ", "")).toBe(text.replaceAll(" ", ""))
        expect(lines.filter((line) => /[「（『“]$|^[」）』”，]/.test(line))).toEqual([])
      }
    }
  })

  it.each([
    ["He got ’em, ’cause I said “no”", ["He ", "got ", "’em, ", "’cause ", "I ", "said ", "“no”"]],
    ["Han sa ”Hej” och gick", ["Han ", "sa ", "”Hej” ", "och ", "gick"]],
    ["»Hallo«, sagte er", ["»Hallo«, ", "sagte ", "er"]],
    ["Er sagte „Hallo“ und", ["Er ", "sagte ", "„Hallo“ ", "und"]],
    ["Il a dit « oui, merci » !", ["Il ", "a ", "dit ", "« oui, ", "merci » !"]],
    ["(  so …what?)\n ”Nej”", ["(  so …", "what?)", "\n", " ", "”Nej”"]],
    ["the dogs’ bowl", ["the ", "dogs’ ", "bowl"]],
  ])("tells a quote that opens from one that closes, and an apostrophe: %s", (text, tokens) => {
    expect(lineTokens(text)).toEqual(tokens)
  })

  it("never starts a line with punctuation that ends one", () => {
    const text = "我们快走吧，他们来了！不要回头。快点，再快点！"
    for (const width of [2, 3, 4, 5, 6, 7]) {
      const { lines } = wrapHorizontal(lineTokens(text), 10, width * 10, measure)
      expect(lines.join("")).toBe(text)
      expect(lines.filter((line) => NO_LINE_START.includes(line[0]!))).toEqual([])
    }
  })

  it("keeps English words whole", () => {
    const tokens = lineTokens("The quick brown fox jumps over the lazy dog")
    expect(wrapHorizontal(tokens, 10, 60, measure)).toEqual({
      lines: ["The quick", "brown fox", "jumps over", "the lazy dog"],
      cuts: 0,
    })
  })

  it("hyphenates a word that can't fit a line on its own", () => {
    for (const text of ["Aaaaaaaaaaaaaaaargh!", "No! Aaaaaaaaaaaaaaaargh!"]) {
      const { lines, cuts } = wrapHorizontal(lineTokens(text), 10, 50, measure)
      expect(cuts).toBe(2)
      expect(lines.filter((line) => line.endsWith("-"))).toHaveLength(2)
      expect(lines.join("").replaceAll(/[- ]/g, "")).toBe(text.replaceAll(" ", ""))
      expect(lines.filter((line) => measure(line, 10) > 50)).toEqual([])
    }
  })

  it("leaves no letter of a word alone at a hyphen", () => {
    expect(wrapHorizontal(["Aaargh"], 10, 10, measure).lines).toEqual(["Aa", "ar", "gh"])
  })

  it("never cuts between a letter and its marks", () => {
    expect(wrapHorizontal(["ก็ก็ก็"], 10, 15, measure).lines).toEqual(["ก็", "ก็", "ก็"])
  })
})

describe("fitHorizontal", () => {
  const areaOf = (width: number, height: number) => ({ width, height, centerX: 0, centerY: 0 })
  const fit = (text: string, width: number, height: number, sourceSize = 40) =>
    fitHorizontal(text, [areaOf(width, height)], sourceSize, 12, measure)

  it("makes the text smaller until it fits the area", () => {
    const { size, lines } = fit("我们快走吧，他们来了！", 60, 60)
    expect(lines.length * size * 1.25).toBeLessThanOrEqual(60)
    for (const line of lines) expect(measure(line, size)).toBeLessThanOrEqual(60 * 1.04)
    expect(size).toBeLessThan(40)
  })

  // Narrow and tall, as the room of Japanese columns is: large letters fit it only in pieces.
  it.each([
    "I think it's impressive...",
    "Even a teacher who panics easily",
    "Creo que es una respuesta impresionante",
    "Даже учитель впадает в панику",
    "Ich finde das beeindruckend",
  ])("keeps every word whole where a smaller size can: %s", (text) => {
    for (const width of [100, 120, 160, 200]) {
      const { size, lines } = fit(text, width, 260)
      expect(lines.flatMap(wordsOf)).toEqual(wordsOf(text))
      expect(size).toBeGreaterThanOrEqual(12)
      // One size more, and a word would no longer fit its line or the text the area.
      const longest = Math.max(...wordsOf(text).map((word) => measure(word, size + 1)))
      const next = wrapHorizontal(lineTokens(text), size + 1, width, measure)
      expect(longest > width || next.lines.length * (size + 1) * 1.25 > 260 || size === 50).toBe(
        true,
      )
    }
  })

  it("hyphenates as few words as it can when whole ones would be too small to read", () => {
    // "Unbelievable" would need 10 px letters; "strength" still fits whole at 15.
    const { size, lines } = fit("Unbelievable strength", 60, 260)
    expect(lines).toEqual(["Unbelie-", "vable", "strength"])
    expect(size).toBe(15)
  })

  it("never cuts a word of a script without hyphens as long as it fits smaller", () => {
    const text = "والمسؤوليات"
    expect(fit(text, 60, 260)).toMatchObject({ size: 10, lines: [text] })
  })

  it("takes the area that lets the text be larger", () => {
    const areas = [areaOf(60, 200), areaOf(120, 80)]
    const { area, size } = fitHorizontal("Impossible...", areas, 40, 12, measure)
    expect(area).toBe(areas[1])
    expect(size).toBe(18)
  })
})

describe("columns", () => {
  it("turns punctuation, and keeps a number of one or two digits in one cell", () => {
    expect(columnCells("第12话，3人（啊！）")).toEqual([
      "第",
      "12",
      "话",
      "︐",
      "3",
      "人",
      "︵",
      "啊",
      "︕",
      "︶",
    ])
    expect(columnCells("2026年")).toEqual(["2", "0", "2", "6", "年"])
    expect(columnCells("【注】ラーメン〜‥").join("")).toBe("︻注︼ラ丨メン︴︰")
    expect(columnCells("まさか――—").join("")).toBe("まさか︱︱︱")
  })

  it.each([
    ["an emoji", ["爱", "❤️", "哦"]],
    ["its skin tone", ["好", "👍🏻", "走"]],
    ["one of several joined", ["一", "👨‍👩‍👧", "人"]],
    ["a flag", ["去", "🇯🇵", "吧"]],
    ["a number in a key", ["按", "1️⃣", "12"]],
    ["a kana's marks", ["か\u3099", "ん", "ｶﾞ"]],
  ])("keeps a character whole that is made of several: %s", (_, cells) => {
    expect(columnCells(cells.join(""))).toEqual(cells)
  })

  // Turned, "8,000" would be an 8 that ends a clause, and three noughts.
  it.each([
    ["8,000日元。", "8,000日元︒"],
    ["１，０００，０００人", "1,000,000人".replaceAll(/\d/g, (digit) => "０１"[Number(digit)]!)],
    ["3.5米.", "3.5米︒"],
    ["全国No.1,", "全国No.1︐"],
    ["1,2,3, 10,00", "1︐2︐3︐ 10︐00"],
  ])("turns no mark inside a number or a word: %s", (text, column) => {
    expect(columnCells(text).join("")).toBe(column)
  })

  it("makes an ellipsis of dots in a row, and leaves the one that ends a sentence", () => {
    expect(columnCells("等等...走.").join("")).toBe("等等︙走︒")
    expect(columnCells("我......").join("")).toBe("我︙︙")
  })

  it.each([
    "我们快走吧，他们来了！不要回头。快点，再快点！",
    "你在说什么呢～快点过来啊～",
    "他说：快走；别回头~好",
    "ちょっと、ラーメン食べてっちゃったの〜？",
    "一共1,000,000日元。第1.25话",
  ])("never starts a column with what belongs to the one before: %s", (text) => {
    for (const height of [30, 40, 50, 60, 70]) {
      const { columns } = fitVertical(text, 200, height, 10, 10)
      expect(columns.flat()).toEqual(columnCells(text))
      for (const column of columns) {
        expect(",.︐︑︒︓︔︕︖︙︶﹂﹄︾︴丨ょっゃ").not.toContain(column[0])
      }
    }
  })

  // Also where a word is longer than a column, and cut, or a column has room for one character.
  it.each(["这种情况下，「每点单价」，也就是说（笑）", "叫『Constantinople』的「（城）」", "“好”"])(
    "never ends a column with a mark that opens something: %s",
    (text) => {
      for (const height of [10, 20, 30, 40, 50, 60, 70, 80]) {
        const { columns } = fitVertical(text, 300, height, 10, 10)
        expect(columns.flat()).toEqual(columnCells(text))
        for (const column of columns)
          expect(["﹁", "﹃", "︵", undefined]).not.toContain(column.at(-1))
      }
    },
  )

  const columnsOf = (...args: Parameters<typeof fitVertical>) => {
    const { size, columns } = fitVertical(...args)
    return [size, ...columns.map((column) => column.join(""))]
  }

  it("keeps a number or a word in one column", () => {
    const text = "每年有8000人从全国81所医科大学毕业"
    expect(columnsOf(text, 190, 260, 38, 12)).toEqual([
      38,
      "每年有",
      "8000人从",
      "全国81所医科",
      "大学毕业",
    ])
    expect(columnsOf("就能very快", 100, 180, 30, 12)).toEqual([30, "就能", "very快"])
    expect(columnsOf("就能cafe\u0301快", 100, 180, 30, 12)).toEqual([30, "就能", "cafe\u0301快"])
    expect(columnsOf("一共8,000日元", 100, 180, 30, 12)).toEqual([27, "一共", "8,000", "日元"])
    expect(columnsOf("一共８，０００日元", 100, 180, 30, 12)).toEqual([
      27,
      "一共",
      "８,０００",
      "日元",
    ])
  })

  it("makes the text smaller for it, and cuts it only where it couldn't be read whole", () => {
    expect(columnsOf("38000日元", 100, 170, 40, 12)).toEqual([32, "38000", "日元"])
    expect(columnsOf("38000日元", 100, 170, 40, 33)).toEqual([40, "3800", "0日元"])
  })

  it("sets Chinese and Japanese in columns, other languages in lines", () => {
    expect(["zh-Hans", "zh-Hant", "ja", "yue"].map(writesInColumns)).toEqual([
      true,
      true,
      true,
      true,
    ])
    expect(["en", "ko", "pt-BR", "jv"].map(writesInColumns)).toEqual([false, false, false, false])
  })
})

describe("typesetBlock", () => {
  const columns = { others: [], columns: true, readableSize: 12, measure }
  const lines = { others: [], columns: false, readableSize: 12, measure }

  it("sets vertical lettering in columns, for a language that writes them", () => {
    const vertical = block({ box: [100, 100, 160, 300], vertical: true, text: "我们走吧。" })
    expect(typesetBlock(vertical, columns)?.mode).toBe("vertical")
    expect(typesetBlock({ ...vertical, text: "Let's go." }, lines)?.mode).toBe("horizontal")
  })

  // Straight, a quote doesn't tell whether it opens. Some models write them so in Chinese.
  it.each([
    [true, '他说"你好"了', "他说﹁你好﹂了"],
    [true, '说"Hello"和"走"', "说﹁Hello﹂和﹁走﹂"],
    [false, '他说"你好"了', "他说“你好”了"],
    [true, '高5"的', '高5"的'],
    [false, '"Hello"', '"Hello"'],
  ])("tells the quotes that open from those that close: columns %s, %s", (vertical, text, set) => {
    const layout = typesetBlock(block({ box: [0, 0, 400, 400], vertical, text }), columns)!
    expect(layout.lines.flat().join("")).toBe(set)
  })

  it("turns the text as the original was turned", () => {
    const layout = typesetBlock(block({ angle: -12, text: "Bang!" }), lines)
    expect(layout).toMatchObject({ mode: "horizontal", angle: -12 })
  })

  it("lets text alone in its bubble take most of it, and keeps text that shares one in its box", () => {
    const bubble: [number, number, number, number] = [60, 60, 300, 260]
    const alone = typesetBlock(block({ bubble, text: "Where did everyone go?" }), lines)!
    const shared = typesetBlock(block({ bubble, text: "Where did everyone go?" }), {
      ...lines,
      others: [[100, 180, 200, 240]],
    })!
    expect(alone.width).toBeGreaterThan(110)
    expect(alone.width).toBeLessThanOrEqual(240 * 0.82)
    expect(shared.width).toBeLessThanOrEqual(110 * 1.04)
    // Within the bubble, with a margin.
    expect(alone.centerX - alone.width / 2).toBeGreaterThanOrEqual(60)
    expect(alone.centerX + alone.width / 2).toBeLessThanOrEqual(300)
  })

  it("spreads lines over the width a column left free in its bubble", () => {
    const bubble: [number, number, number, number] = [100, 100, 220, 300]
    const column = block({
      box: [135, 130, 185, 270],
      vertical: true,
      lineCount: 1,
      bubble,
      text: "Impossible...",
    })
    const layout = typesetBlock(column, lines)!
    expect(layout.lines).toEqual([["Impossible..."]])
    expect(layout.width).toBeGreaterThan(120 * 0.8)
    expect(layout.width).toBeLessThanOrEqual(120 * 0.9)
    expect(layout.centerX).toBeCloseTo(160)
  })

  it("keeps a text on its own side of a bubble it shares", () => {
    const bubble: [number, number, number, number] = [100, 100, 400, 300]
    const right: [number, number, number, number] = [290, 120, 330, 260]
    const left: [number, number, number, number] = [240, 140, 280, 280]
    const layout = typesetBlock(
      block({ box: right, vertical: true, lineCount: 1, bubble, text: "Really?" }),
      { ...lines, others: [left] },
    )!
    expect(layout.lines).toEqual([["Really?"]])
    expect(layout.width).toBeGreaterThan(40 * 1.1)
    expect(layout.centerX - layout.width / 2).toBeGreaterThanOrEqual(285)
  })

  it("stays around lettering that sat far to one side of its bubble's box", () => {
    // The rest of the box is spikes, with the picture between them.
    const bubble: [number, number, number, number] = [100, 100, 230, 320]
    const layout = typesetBlock(
      block({ box: [108, 120, 148, 290], vertical: true, lineCount: 1, bubble, text: "Haaaaah!!" }),
      lines,
    )!
    expect(layout.centerX + layout.width / 2).toBeLessThan(200)
  })

  it("outlines text that sat over the picture", () => {
    expect(typesetBlock(block({ outline: true }), lines)?.strokeWidth).toBeGreaterThanOrEqual(2)
    expect(typesetBlock(block({ outline: false }), lines)?.strokeWidth).toBe(0)
  })

  it("sets nothing for a block without a translation", () => {
    expect(typesetBlock(block({ text: null }), lines)).toBeNull()
    expect(typesetBlock(block({ text: "  " }), lines)).toBeNull()
  })
})

/** The corners of a rectangle turned around its centre. */
function cornersOf({
  centerX,
  centerY,
  width,
  height,
  angle,
}: Pick<TypesetLayout, "centerX" | "centerY" | "width" | "height" | "angle">) {
  const theta = (angle * Math.PI) / 180
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([right, down]) => {
    const x = (right! * width) / 2
    const y = (down! * height) / 2
    return [
      centerX + x * Math.cos(theta) - y * Math.sin(theta),
      centerY + x * Math.sin(theta) + y * Math.cos(theta),
    ] as const
  })
}

function boxAround(corners: (readonly [number, number])[]): MangaBlock["box"] {
  const xs = corners.map(([x]) => x)
  const ys = corners.map(([, y]) => y)
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

describe("turned text", () => {
  const options = { others: [], columns: true, readableSize: 12, measure }

  // As the server found them: hearts beside three lines, counted as a fourth, and two lines whose
  // box cuts their corners off. A line was 38 px high in the one and 24 in the other.
  it.each([
    [[61.9, 142.1, 327.2, 311.1], -26.3, 4, "她今天有点粗心大意。", 38],
    [[265.2, 706, 664.4, 790], -9.1, 2, "偶尔有点小脾气，却又温柔体贴到不行的恋爱故事。", 24],
  ] as const)(
    "is about as large as the original, whatever else is in its box: %j",
    (box, angle, lineCount, text, lineHeight) => {
      const layout = typesetBlock(block({ box: [...box], angle, lineCount, text }), options)!
      expect(layout.size).toBeGreaterThan(lineHeight * 0.82 * 0.85)
      expect(layout.size).toBeLessThan(lineHeight * 0.82 * 1.3)
      expect(layout.lines.length).toBeGreaterThan(1)
    },
  )

  it("is no larger than the original can have been", () => {
    // The shortest line the server takes for turned: its box leaves no doubt about the size.
    const place = { centerX: 400, centerY: 400, width: 75, height: 30, angle: 20 }
    const line = block({ box: boxAround(cornersOf(place)), angle: 20, lineCount: 1, text: "走" })
    expect(typesetBlock(line, options)!.size).toBe(Math.floor(30 * 0.82))
  })

  it("keeps the size of the original at any angle, also where the box is a little too small", () => {
    const misfits: object[] = []
    for (const angle of [-38, -30, -20, -10, -6, 6, 12, 25, 38]) {
      for (const lineCount of [1, 2, 3, 5]) {
        for (const shrink of [1, 0.94]) {
          const lineHeight = 30
          const size = { width: 200, height: lineCount * lineHeight }
          const whole = boxAround(cornersOf({ centerX: 400, centerY: 400, ...size, angle }))
          const box = whole.map((edge) => 400 + (edge - 400) * shrink) as MangaBlock["box"]
          // As long as what the original's lines hold.
          const text = "字".repeat(Math.floor((lineCount * 200) / (lineHeight * 0.82)))
          const layout = typesetBlock(block({ box, angle, lineCount, text }), options)!
          const ratio = layout.size / (lineHeight * 0.82)
          // No further out of the box than upright text may go.
          const [x0, y0, x1, y1] = boxAround(cornersOf(layout))
          const inBox =
            x1 - x0 <= (box[2] - box[0]) * 1.1 + 2 && y1 - y0 <= (box[3] - box[1]) * 1.1 + 2
          if (ratio < 0.7 || ratio > 1.4 || !inBox) {
            misfits.push({ angle, lineCount, shrink, ratio, inBox })
          }
        }
      }
    }
    expect(misfits).toEqual([])
  })
})

describe("typesetBlocks", () => {
  const options = { columns: true, readableSize: 12, measure }
  const alone = (text: MangaBlock) => typesetBlock(text, { ...options, others: [] })!
  const layoutsOf = (blocks: MangaBlock[], changed: Partial<typeof options> = {}) => {
    const layouts = typesetBlocks(blocks, { ...options, ...changed })
    return blocks.map(({ id }) => layouts.find((set) => set.block.id === id)!.layout)
  }

  /** Whether two texts' letters are drawn over one another: no side of either has them apart. */
  const meet = (...texts: TypesetLayout[]) =>
    texts.every(({ angle }) =>
      [angle, angle + 90].every((axis) => {
        const theta = (axis * Math.PI) / 180
        const [one, other] = texts.map((text) => {
          // Without the space around the lines.
          const height = text.height - (text.mode === "horizontal" ? text.size * 0.25 : 0)
          const width = text.width - (text.mode === "vertical" ? text.size * 0.22 : 0)
          return cornersOf({ ...text, width, height }).map(
            ([x, y]) => x * Math.cos(theta) + y * Math.sin(theta),
          )
        })
        return Math.max(...one!) > Math.min(...other!) && Math.max(...other!) > Math.min(...one!)
      }),
    )

  // As the server found them: a slanted line and two level ones in one box, which reaches over the
  // line below. The lines were 30 px high.
  const mixed = block({
    id: 0,
    box: [150.2, 160.7, 815.7, 318.3],
    lineCount: 3,
    text: "对同班的她一见钟情之后，他每天都想要和她搞好关系。",
  })
  const below = block({
    id: 1,
    box: [211.6, 285.1, 651.8, 328.2],
    lineCount: 1,
    text: "非常认真又可爱的女同学。",
  })

  it("sets a text apart from another that its box reaches over", () => {
    expect(meet(alone(mixed), alone(below))).toBe(true)
    for (const blocks of [
      [mixed, below],
      [below, mixed],
    ]) {
      const layouts = layoutsOf(blocks)
      expect(meet(...layouts)).toBe(false)
      for (const [index, { size, lines }] of layouts.entries()) {
        expect(lines.flat().join("")).toBe(blocks[index]!.text)
        expect(size).toBeGreaterThan(30 * 0.82)
        expect(size).toBeLessThan(30 * 0.82 * 1.6)
      }
    }
  })

  /** Two slanted lines of 30 px, one under the other. */
  const captions = (angle: number, apart: number, lengths: [number, number]) =>
    lengths.map((width, id) => {
      const centerY = 400 + (id * apart) / Math.cos((angle * Math.PI) / 180)
      const box = boxAround(cornersOf({ centerX: 400, centerY, width, height: 30, angle }))
      return block({ id, box, angle, lineCount: 1, text: "他们就这样一起走回家了" })
    })

  it.each([
    [20, 56, [300, 299]],
    [20, 56, [300, 260]],
    [-20, 56, [260, 300]],
    [30, 45, [300, 260]],
  ] as const)(
    "keeps slanted lines near the original's size where they stand close: %s°, %s px apart, %j",
    (angle, apart, lengths) => {
      const blocks = captions(angle, apart, [...lengths])
      expect(meet(...blocks.map(alone))).toBe(true)
      const layouts = layoutsOf(blocks)
      expect(meet(...layouts)).toBe(false)
      for (const { size } of layouts) {
        expect(size).toBeGreaterThan(30 * 0.82 * 0.9)
        expect(size).toBeLessThan(30 * 0.82 * 1.25)
      }
    },
  )

  it("leaves texts as they are where only their boxes overlap, or the space around lines", () => {
    const short = { ...mixed, text: "好。" }
    const lines = [100, 148].map((top, id) =>
      block({ id, box: [100, top, 400, top + 50], lineCount: 1, text: "就这样吧" }),
    )
    for (const blocks of [[short, below], captions(20, 90, [300, 260]), lines]) {
      const [one, other] = blocks.map(({ box }) => box)
      expect(one![3]).toBeGreaterThan(other![1])
      expect(meet(...blocks.map(alone))).toBe(false)
      expect(layoutsOf(blocks)).toEqual(blocks.map(alone))
    }
  })

  // The boxes of two bubbles that stand side by side, one a little lower, as the server found them.
  it("moves texts apart before it makes them smaller than the originals", () => {
    const blocks = [
      block({ id: 0, box: [351.8, 108.4, 458.5, 279.1], text: "I never thought you would say so" }),
      block({ id: 1, box: [256.5, 172.3, 380.4, 344.6], text: "Neither did I, to be honest" }),
    ].map((text) => ({ ...text, vertical: true, lineCount: 3 }))
    const first = blocks.map(alone)
    expect(meet(...first)).toBe(true)
    const layouts = layoutsOf(blocks, { columns: false })
    expect(meet(...layouts)).toBe(false)
    for (const [index, { size, centerX, width }] of layouts.entries()) {
      const [x0, , x1] = blocks[index]!.box
      expect(size).toBeGreaterThan(first[index]!.size * 0.8)
      // No further out of the box than it may be wider.
      expect(Math.abs(centerX - (x0 + x1) / 2) + width / 2).toBeLessThan((x1 - x0) * 0.55 + 2)
    }
  })

  it("keeps a text in its box when more than one pushes it", () => {
    const blocks = [
      block({ id: 0, box: [10, 60, 270, 150], lineCount: 1, text: "字".repeat(5) }),
      block({ id: 1, box: [210, 40, 440, 130], lineCount: 1, text: "字".repeat(7) }),
      block({ id: 2, box: [170, 80, 410, 170], lineCount: 1, text: "字".repeat(9) }),
    ]
    for (const [index, { centerX, width }] of layoutsOf(blocks).entries()) {
      const [x0, , x1] = blocks[index]!.box
      expect(Math.abs(centerX - (x0 + x1) / 2) + width / 2).toBeLessThan((x1 - x0) * 0.55 + 2)
    }
  })

  it("stays at about the originals' size where there is no room for both, and comes to an end", () => {
    let measured = 0
    const counted = (text: string, size: number) => {
      if (++measured > 100_000) throw new Error("It doesn't end")
      return measure(text, size)
    }
    /** Three texts nearly on top of one another, in boxes this high. */
    const pile = (height: number) =>
      [100, 101, 102].map((top, id) =>
        block({ id, box: [100, top, 100 + 2 * height, top + height], lineCount: 1 }),
      )
    const sizes = layoutsOf(pile(20), { measure: counted }).map(({ size }) => size)
    expect(sizes).toEqual(sizes.map(() => Math.floor(20 * 0.82 * 0.8)))
    // Too small to begin with.
    expect(layoutsOf(pile(6), { measure: counted })).toEqual(pile(6).map(alone))
    // One of them is: the other still goes back to the original's size.
    const [large, small] = [pile(20)[0]!, { ...pile(6)[0]!, id: 1 }]
    const [size] = layoutsOf([large, small], { measure: counted }).map((layout) => layout.size)
    expect(size).toBe(Math.floor(20 * 0.82 * 0.8))
  })

  it("counts a block without a translation among those of its bubble", () => {
    const bubble: MangaBlock["box"] = [60, 60, 300, 260]
    const text = block({ id: 0, bubble, text: "她们都到哪里去了？" })
    const kept = block({ id: 1, bubble, box: [100, 180, 200, 240], text: null })
    const layouts = typesetBlocks([text, kept], options)
    expect(layouts).toEqual([
      { block: text, layout: typesetBlock(text, { ...options, others: [kept.box] }) },
    ])
    expect(layouts[0]!.layout).not.toEqual(alone(text))
  })
})
