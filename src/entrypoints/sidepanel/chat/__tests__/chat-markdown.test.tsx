// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest"
import { ChatMarkdown } from "../chat-markdown"

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
  getUiLocale: () => "en",
}))

const TABLE = ["| Line | Since |", "| --- | --- |", "| Paris – Vienne | 2021 |"].join("\n")

/**
 * jsdom lays nothing out: a table's box is 250px wide, and the table as wide
 * as `widthFor` says for the layout its box was given.
 */
function layOut(widthFor: (columnMin: string, edge: string) => number) {
  const box = (el: HTMLElement) => el.parentElement?.style
  const scrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollWidth")
  const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth")
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
    configurable: true,
    get(this: HTMLElement) {
      const style = box(this)
      if (!style?.getPropertyValue("--table-edge")) return 0
      return widthFor(
        style.getPropertyValue("--table-column-min"),
        style.getPropertyValue("--table-edge"),
      )
    },
  })
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => 250,
  })
  return () => {
    if (scrollWidth) Object.defineProperty(HTMLElement.prototype, "scrollWidth", scrollWidth)
    if (clientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", clientWidth)
  }
}

let restore: (() => void) | undefined
afterEach(() => restore?.())

/** The layout the table's box was given. */
function layoutOf() {
  const box = screen.getByRole("table").parentElement!.parentElement!
  return {
    column: box.style.getPropertyValue("--table-column-min"),
    first: box.style.getPropertyValue("--table-first-min"),
    edge: box.style.getPropertyValue("--table-edge"),
  }
}

describe("ChatMarkdown tables", () => {
  it("are laid out as they come when the least widths do not fit, and are still shown whole", () => {
    restore = layOut((column) => (column === "3em" ? 290 : 245))
    render(<ChatMarkdown text={TABLE} />)
    expect(layoutOf()).toEqual({ column: "0px", first: "0px", edge: "8px" })
    expect(screen.queryByRole("button", { name: "sidePanel.chat.scrollRight" })).toBeNull()
  })

  it("scroll, squeezing less, only when even that does not fit", () => {
    restore = layOut((column) => (column === "4.5em" ? 400 : 300))
    render(<ChatMarkdown text={TABLE} />)
    expect(layoutOf()).toEqual({ column: "4.5em", first: "4.5em", edge: "12px" })
    expect(screen.getByRole("button", { name: "sidePanel.chat.scrollRight" })).toBeInTheDocument()
  })

  it.each([
    ["in Arabic", "| الميزة | القيمة |\n| --- | --- |\n| أنواع ثابتة | نعم |"],
    [
      "in a list in Arabic",
      "- مقارنة:\n\n  | الميزة | القيمة |\n  | --- | --- |\n  | أنواع ثابتة | نعم |",
    ],
  ])("scroll from the right, when they are %s", (_, text) => {
    restore = layOut((column) => (column === "4.5em" ? 400 : 300))
    const scrollBy = vi.fn<typeof HTMLElement.prototype.scrollBy>()
    let scrolled = 0
    Object.defineProperties(HTMLElement.prototype, {
      scrollBy: { configurable: true, value: scrollBy },
      scrollLeft: { configurable: true, get: () => scrolled, set: () => {} },
    })
    onTestFinished(() => {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollBy")
      Reflect.deleteProperty(HTMLElement.prototype, "scrollLeft")
    })

    render(<ChatMarkdown text={text} />)
    const more = screen.getByRole("button", { name: "sidePanel.chat.scrollLeft" })
    fireEvent.click(more)
    expect(scrollBy).toHaveBeenCalledWith({ left: -200, behavior: "smooth" })

    // At its end: the browser counts down from 0.
    scrolled = -150
    fireEvent.scroll(screen.getByRole("table").parentElement!)
    expect(more).not.toBeInTheDocument()
  })

  it("scroll the other way once they turn out to be in Arabic", () => {
    restore = layOut((column) => (column === "4.5em" ? 400 : 300))
    const head = "| Name | Type | Year |\n| --- | --- | --- |\n"
    const { rerender } = render(<ChatMarkdown text={head} reader="rtl" writing />)
    expect(screen.getByRole("button", { name: "sidePanel.chat.scrollRight" })).toBeInTheDocument()

    rerender(<ChatMarkdown text={`${head}| لغة برمجة | أنواع ثابتة | قديمة |`} reader="rtl" />)
    expect(screen.getByRole("button", { name: "sidePanel.chat.scrollLeft" })).toBeInTheDocument()
  })

  // A refit while the answer streams would otherwise stop a scroll the › button started.
  it("leave the scroll alone when trying the layouts did not move it", () => {
    restore = layOut((column) => (column === "4.5em" ? 400 : 300))
    let refit = () => {}
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          refit = callback
        }
        observe() {}
        disconnect() {}
      },
    )
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    let scrolled = 0
    const writes: number[] = []
    Object.defineProperty(HTMLElement.prototype, "scrollLeft", {
      configurable: true,
      get: () => scrolled,
      set: (value: number) => {
        writes.push(value)
        scrolled = value
      },
    })
    onTestFinished(() => {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollLeft")
    })

    render(<ChatMarkdown text={TABLE} />)
    scrolled = 120
    refit()
    expect(writes).toEqual([])
    expect(scrolled).toBe(120)
  })

  it("bold text next to CJK punctuation", () => {
    render(<ChatMarkdown text="**revival（复兴）**是一个词。" />)
    expect(screen.getByText("revival（复兴）").tagName).toBe("STRONG")
  })
})

describe("ChatMarkdown in Arabic", () => {
  it("keeps code left to right, in a list too", () => {
    render(<ChatMarkdown text={"1. ثبّت الحزمة:\n\n   ```\n   npm install\n   ```"} />)
    expect(screen.getByRole("list")).toHaveAttribute("dir", "rtl")
    expect(screen.getByText("npm install").closest("pre")).toHaveAttribute("dir", "ltr")
  })

  it.each([
    ["rtl", "opens with an English word", "Python هي لغة برمجة عالية المستوى."],
    ["rtl", "has many names in it", "لغات مثل TypeScript, JavaScript, CoffeeScript, Dart."],
    ["rtl", "gives a phrase and its meaning", "take off: يقلع أو يخلع"],
    ["rtl", "has code in it", "شغّل `npm install --save-dev typescript vitest` أولًا."],
    ["rtl", "has an address in it", "المصدر: https://en.wikipedia.org/wiki/TypeScript"],
    [
      "ltr",
      "is in English, about an Arabic word",
      "A كتاب is what you read, a مكتبة where you get it.",
    ],
  ])("runs %s for an Arabic reader where it %s", (dir, _, text) => {
    const { container } = render(<ChatMarkdown text={text} reader="rtl" />)
    expect(container.querySelector("p")).toHaveAttribute("dir", dir)
  })

  it.each([
    ["ltr", "explains a word in English", "كتاب means book in Arabic."],
    ["ltr", "explains a word in Chinese", "كتاب 的意思是“书”。"],
    ["ltr", "gives a phrase and its meaning", "صباح الخير: Good morning"],
    ["ltr", "has no words", "7 × 8 = 56"],
    ["rtl", "is an example in Arabic", "تضيف TypeScript الأنواع إلى JavaScript منذ عام 2012."],
  ])("runs %s for someone who learns Arabic where it %s", (dir, _, text) => {
    const { container } = render(<ChatMarkdown text={text} />)
    expect(container.querySelector("p")).toHaveAttribute("dir", dir)
  })

  // However many words the other sides have, and however many sides there are.
  it.each([
    ["ltr", "- مع السلامة – Goodbye\n- مرحبا – Hello"],
    ["ltr", "1. **يوم الأحد**: Sunday"],
    ["ltr", "- مع السلامة (Goodbye)"],
    ["ltr", "- **كتاب** (كُتُب) – a book"],
    ["ltr", "- אב → אבות (father)"],
    ["ltr", "- مع السلامة → goodbye"],
    ["ltr", "- مع السلامة = goodbye"],
    ["ltr", "- Father – אב (אבות, שם עצם)"],
    ["ltr", "## مع السلامة (تحية) – Goodbye"],
    ["ltr", "| العبارة العربية | English |\n| --- | --- |\n| مع السلامة | Goodbye |"],
    ["ltr", "| كتاب | book | قرأت كتابًا جديدًا |\n| --- | --- | --- |"],
    // What is under the word, or on its next line, is no part of the word's own line.
    ["ltr", "- **كتاب**\n  - Meaning: book\n  - Example: قرأت كتابًا جديدًا أمس في المكتبة العامة"],
    ["ltr", "- **كتاب** – book\n  - قرأت كتابًا جديدًا أمس في المكتبة العامة"],
    ["ltr", "- **مع السلامة**\n  Goodbye"],
    ["ltr", "1. كتاب – book\n\n   قرأت كتابًا جديدًا أمس في المكتبة العامة"],
    ["rtl", "- **abandon**\n  - المعنى: يتخلى عن\n  - مثال: They had to abandon the car"],
    ["rtl", "1. go: يذهب. Example: I go to school every day."],
    ["rtl", "- could you please help me – ساعدني"],
    ["rtl", "- **abandon** (verb): يتخلى عن شيء"],
    ["rtl", "- متردد: reluctant (an adjective)"],
    ["rtl", "| could you please help me | ساعدني |\n| --- | --- |"],
    ["rtl", "| Word | Type | Meaning |\n| --- | --- | --- |\n| passport | noun | جواز سفر |"],
    [
      "rtl",
      "| Word | Meaning | Example |\n| --- | --- | --- |\n| adapt | يتكيّف | We had to adapt. |",
    ],
  ] as const)("runs as the reader does, %s, where a side is all theirs: %s", (reader, text) => {
    const { container } = render(<ChatMarkdown text={text} reader={reader} />)
    expect(container.querySelector("[dir]")).toHaveAttribute("dir", reader)
  })

  it.each([
    ["ltr", "rtl", "a name in an Arabic item", "- تأسست شركة Google: عام 1998 في كاليفورنيا"],
    ["ltr", "rtl", "a name in brackets", "- أستخدم لغة برمجة (Python) كل يوم"],
    ["rtl", "ltr", "a word in an English item", "- I have a cup of coffee (قهوة) before work."],
    ["rtl", "ltr", "a word an English item begins with", "- قهوة (coffee) is what people drink."],
    ["rtl", "ltr", "one before a comma", "- قهوة (coffee), tea and milk are drinks."],
    ["ltr", "rtl", "nothing after a colon", "- أدوات مثل TypeScript:"],
    ["ltr", "rtl", "a name in a sentence", "قال لي المدير (Ahmed): نلتقي غدًا في المكتب."],
    ["rtl", "ltr", "a word in a sentence", "Fairuz (فيروز) is a singer from Lebanon."],
  ] as const)("doesn't, for %s but %s, for %s", (reader, dir, _, text) => {
    const { container } = render(<ChatMarkdown text={text} reader={reader} />)
    expect(container.querySelector("[dir]")).toHaveAttribute("dir", dir)
  })

  it.each([
    [
      "a cell",
      "| العبارة | المعنى |\n| --- | --- |\n| How **are** you? | كيف حالك؟ |",
      "How are you?",
    ],
    ["an item", "- أمثلة:\n- I like `tea`.", "I like tea."],
    ["an item with a list in it", "- أمثلة\n- I like tea.\n  - أحب الشاي.", "I like tea."],
    ["an item's words after code", "- شغّل:\n- ```\n  ls\n  ```\n  Done.", "Done."],
    ["a paragraph of a quote", "> قال لي صديقي:\n>\n> See you later.", "See you later."],
    ["an address", "- الموقع:\n- https://example.com/", "https://example.com/"],
  ])("keeps the full stop of English that fills %s behind it", (_, text, words) => {
    const { container } = render(<ChatMarkdown text={text} reader="rtl" />)
    expect(container.querySelector("[dir]")).toHaveAttribute("dir", "rtl")
    const said = [...container.querySelectorAll('span[dir="ltr"]')]
    expect(said.map((span) => span.textContent.trim())).toEqual([words])
    // It stays on the block's side.
    expect(said[0]!.parentElement).not.toHaveAttribute("dir", "ltr")
  })

  it("does the same for Arabic in an answer from left to right", () => {
    const greetings = "| Arabic | English |\n| --- | --- |\n| صباح الخير! | Good morning! |"
    const { container } = render(<ChatMarkdown text={greetings} />)
    const said = [...container.querySelectorAll("span[dir]")]
    expect(said.map((span) => [span.getAttribute("dir"), span.textContent])).toEqual([
      ["rtl", "صباح الخير!"],
    ])
  })

  // Apart from the words around it, a bold word would change places with them.
  it.each([
    ["a part of the words", "- أمثلة\n- **Python** is nice (رائع)."],
    ["the box of a task", "- [ ] مهمة\n- [ ] Buy milk."],
  ])("leaves %s where it is", (_, text) => {
    const { container } = render(<ChatMarkdown text={text} reader="rtl" />)
    expect(container.querySelector("strong span, span strong, span input")).toBeNull()
  })

  it("gives English answers nothing but the direction of their blocks", () => {
    render(<ChatMarkdown text={"- Run `ls`.\n\n| a | b |\n| --- | --- |\n| `c` | d |"} />)
    expect(document.querySelector("span, code[dir], td [dir]")).toBeNull()
  })

  /** Each side the first block was on from its first word, written a character at a time. */
  function sidesWhileWritten(answer: string, reader: "ltr" | "rtl"): string[] {
    const { container, rerender } = render(<ChatMarkdown text="" reader={reader} writing />)
    const sides: string[] = []
    const look = () => {
      const block = container.querySelector<HTMLElement>("[dir]")
      if (!block || !/\p{L}/u.test(block.textContent)) return
      if (block.dir !== sides.at(-1)) sides.push(block.dir)
    }
    for (let end = 1; end <= answer.length; end += 1) {
      rerender(<ChatMarkdown text={answer.slice(0, end)} reader={reader} writing />)
      look()
    }
    rerender(<ChatMarkdown text={answer} reader={reader} />)
    look()
    return sides
  }

  const PHRASES =
    "| take off | يقلع أو يخلع |\n| look forward to | يتطلع إلى |\n| as far as | على حد |"
  const GREETINGS =
    "| صباح الخير | Good morning |\n| إلى اللقاء | See you |\n| كيف حالك اليوم؟ | How are you? |"
  const SLASHED = "- كتاب: book/novel\n- قلم: pen/pencil\n- هو: he/she/it"
  const WORD_LIST = "- كتاب: book\n- قلم: pen\n- باب: door, gate\n- مدرسة: school"

  it.each([
    [
      "a command is written in it",
      "rtl",
      "1. ثبّت الحزمة:\n\n   ```sh\n   npm install --save-dev typescript @types/node vitest\n   ```\n\n2. ثم شغّلها.",
      ["rtl"],
    ],
    [
      "an address is written in it",
      "rtl",
      "- افتح الموقع https://www.typescriptlang.org/docs/handbook/intro.html\n- ثم اقرأ.",
      ["rtl"],
    ],
    // Nobody can tell before the first Arabic word.
    ["it goes on in Arabic", "rtl", "Python هي لغة برمجة.\n\nخلاصة.", ["ltr", "rtl"]],
    ["an Arabic reader gets words", "rtl", WORD_LIST, ["rtl"]],
    ["someone who learns Arabic gets words", "ltr", WORD_LIST, ["rtl", "ltr"]],
    [
      "each word gets an example under it",
      "ltr",
      "- كتاب – book\n  - قرأت كتابًا جديدًا أمس في المكتبة\n- قلم – pen\n  - كتبت بالقلم الأزرق رسالة طويلة",
      ["rtl", "ltr"],
    ],
    ["their meanings have slashes in them", "ltr", SLASHED, ["rtl", "ltr"]],
    [
      "an Arabic reader gets phrases",
      "rtl",
      `| العبارة | المعنى |\n| --- | --- |\n${PHRASES}`,
      ["rtl"],
    ],
    [
      "an Arabic reader gets phrases under an English head",
      "rtl",
      `| Phrase | Meaning |\n| --- | --- |\n${PHRASES}`,
      ["ltr", "rtl"],
    ],
    [
      "someone who learns Arabic gets phrases",
      "ltr",
      `| Arabic | English |\n| --- | --- |\n${GREETINGS}`,
      ["ltr"],
    ],
    [
      "someone who learns Arabic gets phrases under an Arabic head",
      "ltr",
      `| العبارة | المعنى |\n| --- | --- |\n${GREETINGS}`,
      ["rtl", "ltr"],
    ],
  ] as const)("changes sides no more than it has to while %s", (_, reader, answer, sides) => {
    expect(sidesWhileWritten(answer, reader)).toEqual(sides)
  })
})

describe("ChatMarkdown while the answer is written", () => {
  it.each([
    ["a paragraph", "I like tea.", "P"],
    ["an item", "- أحب الشاي\n- أحب", "LI"],
    // At the end of the words, which is not the end of the line.
    ["an English item in an Arabic list", "- أحب الشاي\n- I like tea.", "SPAN"],
    ["one with a blank line before it", "- أحب الشاي\n\n- I like tea.", "SPAN"],
  ])("ends with a dot after the last words of %s", (_, text, tagName) => {
    const { container } = render(<ChatMarkdown text={text} reader="rtl" writing />)
    const [dot, ...more] = container.querySelectorAll('[data-slot="writing-dot"]')
    expect(more).toEqual([])
    expect(dot!.parentElement!.tagName).toBe(tagName)
    expect(dot!.parentElement!.lastChild).toBe(dot)
  })

  it("shows the unfinished end as it will read, not as Markdown", () => {
    const { container, rerender } = render(<ChatMarkdown text="Read **the" writing />)
    expect(screen.getByText("the").tagName).toBe("STRONG")

    rerender(<ChatMarkdown text="Read **the docs** at [the site](https://exa" writing />)
    expect(container.textContent).toBe("Read the docs at the site")
    expect(screen.queryByRole("link")).toBeNull()
  })

  it("holds back a mark that opens emphasis until its first word comes", () => {
    const { container, rerender } = render(<ChatMarkdown text={"Two:\n\n- **"} writing />)
    expect(container.textContent).not.toContain("*")

    rerender(<ChatMarkdown text={"Two:\n\n- **One**"} writing />)
    expect(screen.getByText("One").tagName).toBe("STRONG")
  })

  // Chinese and Japanese put no space before a mark that opens.
  it("holds back a mark right after a word too, but not an escaped one", () => {
    const { container, rerender } = render(<ChatMarkdown text="今天的几条*" writing />)
    expect(container.textContent).toBe("今天的几条")

    // A mark that closes waits too: Streamdown closes it again.
    rerender(<ChatMarkdown text="今天的几条**主要新闻**" writing />)
    expect(screen.getByText("主要新闻").tagName).toBe("STRONG")

    rerender(<ChatMarkdown text={"Rated 5\\*"} writing />)
    expect(container.textContent).toBe("Rated 5*")
  })

  it("holds back a table until the line under its head has every column", () => {
    const head = "Prices:\n\n| City | Price |"
    const { container, rerender } = render(<ChatMarkdown text={head} writing />)
    expect(container.textContent).toBe("Prices:")

    rerender(<ChatMarkdown text={`${head}\n| --- |`} writing />)
    expect(container.textContent).toBe("Prices:")

    rerender(<ChatMarkdown text={`${head}\n| --- | --- |\n| Paris | 3`} writing />)
    expect(screen.getByRole("table")).toHaveTextContent("CityPriceParis3")
  })

  it("does not hold back lines of pipes that can no longer be a table", () => {
    render(<ChatMarkdown text={"| City | Price |\n| Paris"} writing />)
    expect(screen.getByText(/Paris/)).toHaveTextContent("| City | Price | | Paris", {
      normalizeWhitespace: true,
    })
  })

  it("holds nothing back in code", () => {
    const union = 'Type:\n\n```ts\ntype A =\n  | "a"\n  | "b"'
    const { container, rerender } = render(<ChatMarkdown text={union} writing />)
    expect(container.querySelector("code")).toHaveTextContent('| "a" | "b"')

    rerender(<ChatMarkdown text={"```py\nx = a **"} writing />)
    expect(container.querySelector("code")).toHaveTextContent("x = a **")

    // A fence of tildes is not a strikethrough's marks.
    rerender(<ChatMarkdown text={"Run:\n\n~~~"} writing />)
    expect(container.textContent).toBe("Run:")
    expect(container.querySelector("code")).toBeInTheDocument()
  })

  // Streamdown would cut the answer there until a `>` came.
  it("keeps what follows a < that starts no tag", () => {
    const text = "When a<b, return -1.\n\nOtherwise 1."
    const { container, rerender } = render(<ChatMarkdown text={text} writing />)
    expect(container.textContent).toBe("When a<b, return -1.Otherwise 1.")

    rerender(<ChatMarkdown text={text} />)
    expect(container.textContent).toBe("When a<b, return -1.Otherwise 1.")
  })
})

describe("ChatMarkdown once the answer is written", () => {
  // What is completed while it is written would be made up in a finished answer.
  it("draws its end as the model wrote it, completing nothing", () => {
    const { container, rerender } = render(
      <ChatMarkdown text="English *hound* comes from Proto-Germanic *hundaz." />,
    )
    expect(container.textContent).toBe("English hound comes from Proto-Germanic *hundaz.")

    rerender(<ChatMarkdown text="The range is [0, 1) here." />)
    expect(container.textContent).toBe("The range is [0, 1) here.")
  })
})

describe("ChatMarkdown addresses", () => {
  it("loads no image the answer names, while it is written or after", () => {
    const { container, rerender } = render(<ChatMarkdown text="See ![chart](https://exa" writing />)
    expect(container.querySelector("img")).toBeNull()
    expect(screen.queryByRole("link")).toBeNull()

    rerender(
      <ChatMarkdown
        text={'See ![chart](https://example.com/c.png) and <img src="https://example.com/x.png">'}
      />,
    )
    expect(container.querySelector("img")).toBeNull()
    expect(screen.getByRole("link", { name: "chart" })).toHaveAttribute(
      "href",
      "https://example.com/c.png",
    )
  })

  it("keeps a script address out of a link, and its words in", () => {
    const { container } = render(<ChatMarkdown text="[click](javascript:alert(1))" />)
    expect(container.querySelector("a")?.hasAttribute("href")).toBe(false)
    expect(container.textContent).toBe("click")
  })

  // Single tildes struck the text between two ranges through: 3<del>5 元，时间 2</del>3.
  it("leaves a range like 3~5 as it is written", () => {
    const { container } = render(<ChatMarkdown text="价格 3~5 元，时间 2~3 天" />)
    expect(container.querySelector("del")).toBeNull()
    expect(container.textContent).toBe("价格 3~5 元，时间 2~3 天")
  })
})
