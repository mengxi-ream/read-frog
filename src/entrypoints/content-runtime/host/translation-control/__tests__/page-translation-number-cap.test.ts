// @vitest-environment jsdom

/**
 * Number-only changes in translationOnly, through the whole content-script
 * pipeline.
 *
 * page-translation-mutations.test.ts pins what the manager decides, on swap
 * records built by hand. What the reader then sees also depends on how the
 * REAL planner spreads a translation over the site's text nodes, and on which
 * nodes a framework rewrites or replaces. So this file runs the real traversal,
 * walker and translationOnly swap. Mocked: the provider call, the config and
 * page context it reads, the small-paragraph and target-language filters,
 * decoration and messaging, and Built-in AI's availability check, so a session
 * can start on it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  DEFAULT_BUILT_IN_AI_PROVIDER_ID,
  getBuiltInAiProviderId,
} from "@/utils/constants/provider-ids"
import { GOOGLE_TRANSLATE_PROVIDER_ID } from "@/utils/constants/providers"
import { reportPageTranslationRequestFailed } from "@/utils/host/translate/translation-session"
import { PageTranslationManager } from "../page-translation"

const {
  mockGetLocalConfig,
  mockGetOrCreateWebPageContext,
  mockSendMessage,
  mockTranslateTextForPage,
  mockTranslateTextForPageTitle,
  mockValidateTranslationConfigAndToast,
} = vi.hoisted(() => ({
  mockGetLocalConfig: vi.fn<(...args: any[]) => any>(),
  mockGetOrCreateWebPageContext: vi.fn<(...args: any[]) => any>(),
  mockSendMessage: vi.fn<(...args: any[]) => any>(),
  mockTranslateTextForPage: vi.fn<(...args: any[]) => any>(),
  mockTranslateTextForPageTitle: vi.fn<(...args: any[]) => any>(),
  mockValidateTranslationConfigAndToast: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/config/storage", () => ({ getLocalConfig: mockGetLocalConfig }))
vi.mock("@/utils/host/translate/filter-small-paragraph", () => ({
  shouldFilterSmallParagraph: vi.fn<(...args: any[]) => any>().mockResolvedValue(false),
}))
vi.mock("@/utils/host/translate/target-language-skip", () => ({
  shouldSkipAsTargetLanguage: vi.fn<(...args: any[]) => any>().mockResolvedValue(false),
}))
vi.mock("@/utils/host/translate/translate-text", () => ({
  validateTranslationConfigAndToast: mockValidateTranslationConfigAndToast,
}))
vi.mock("@/utils/host/translate/translate-variants", () => ({
  translateTextForPage: mockTranslateTextForPage,
  translateTextForPageTitle: mockTranslateTextForPageTitle,
}))
vi.mock("@/utils/host/translate/ui/decorate-translation", () => ({
  decorateTranslationNode: vi.fn<(...args: any[]) => any>().mockResolvedValue(undefined),
}))
vi.mock("@/utils/host/translate/webpage-context", () => ({
  getOrCreateWebPageContext: mockGetOrCreateWebPageContext,
}))
vi.mock("@/utils/message", () => ({ sendMessage: mockSendMessage }))
vi.mock("@/utils/providers/provider-ref", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/providers/provider-ref")>()),
  checkProviderAvailability: vi.fn<(...args: any[]) => any>(async (provider: unknown) => ({
    available: true,
    providerRef: { kind: "local", config: provider },
  })),
}))

/** How long the observer mock takes to report an element; a swap lands within a frame. */
let reportDelayMs = 0

/**
 * Reports every element as in view, a moment after it is observed. A browser reports an
 * element within a frame of observing it, and that goes for one the site adds later too: a
 * mock that waits to be told would leave every such element unreported.
 */
class MockIntersectionObserver {
  private readonly targets = new Set<Element>()
  private reporting = false

  constructor(private readonly callback: IntersectionObserverCallback) {}

  observe(target: Element): void {
    this.targets.add(target)
    if (this.reporting) return
    this.reporting = true
    setTimeout(() => {
      this.reporting = false
      const entries = [...this.targets].map(
        (observed) => ({ isIntersecting: true, target: observed }) as IntersectionObserverEntry,
      )
      if (entries.length > 0) this.callback(entries, this as unknown as IntersectionObserver)
    }, reportDelayMs)
  }

  unobserve(target: Element): void {
    this.targets.delete(target)
  }

  disconnect(): void {
    this.targets.clear()
  }
}

/** Long enough for a mutation to reach the provider, had the manager sent it. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 60))
}

/** German writes 97,123.45 as 97.123,45, so the site's number is never in it as written. */
function toGermanNumber(number: string): string {
  return number.replace(/[.,]/g, (mark) => (mark === "," ? "." : ","))
}

function toGerman(html: string): string {
  return html
    .replace("Intro paragraph text here.", "Einleitungsabsatz steht hier.")
    .replace("Bitcoin trades at ", "Bitcoin wird bei ")
    .replace(" dollars", " Dollar gehandelt")
    .replace(/\d[\d.,]*\d/, toGermanNumber)
}

/** Chinese keeps the number as the site wrote it, and the element around it if it has one. */
function toChinese(html: string): string {
  return html
    .replace("Intro paragraph text here.", "这里是介绍段落。")
    .replace("Bitcoin trades at ", "比特币交易价格为")
    .replace(" dollars buys one Bitcoin", "美元可购买一枚比特币")
    .replace(" dollars", "美元")
    .replace(" (record high)", "（历史新高）")
}

const PRICES_TO_THE_CAP = ["97,201.10", "96,850.42", "97,004.77", "98,000.00"]
const PRICES_PAST_THE_CAP = ["97,555.55", "96,001.02"]

async function startTranslated(shown: () => void): Promise<PageTranslationManager> {
  const manager = new PageTranslationManager()
  await manager.start()
  await vi.waitFor(shown)
  return manager
}

/**
 * The first retranslation and the three the cap allows for numbers alone: each change
 * goes to the provider and lands before the next.
 */
async function changeUpToTheCap(change: (value: string) => void, values: string[]): Promise<void> {
  const before = mockTranslateTextForPage.mock.calls.length
  for (const [index, value] of values.entries()) {
    change(value)
    await vi.waitFor(() =>
      expect(mockTranslateTextForPage).toHaveBeenCalledTimes(before + index + 1),
    )
    await settle()
  }
}

describe("number-only changes in translationOnly (real pipeline)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    reportDelayMs = 0
    document.body.innerHTML = ""
    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver)

    mockGetLocalConfig.mockResolvedValue({
      ...DEFAULT_CONFIG,
      pageTranslation: { ...DEFAULT_CONFIG.pageTranslation, mode: "translationOnly" },
    })
    mockGetOrCreateWebPageContext.mockResolvedValue({ url: "", webTitle: "", webContent: "" })
    mockSendMessage.mockResolvedValue(undefined)
    mockTranslateTextForPageTitle.mockResolvedValue("")
    mockValidateTranslationConfigAndToast.mockReturnValue(true)
  })

  describe("past the number cap", () => {
    it("writes the new number into the translation when the site rewrites its text node in place", async () => {
      mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
      document.body.innerHTML = `<p id="ticker">Bitcoin trades at 97,123.45 dollars</p>`
      const ticker = document.getElementById("ticker")!
      const text = ticker.firstChild as Text
      const manager = await startTranslated(() =>
        expect(ticker.textContent).toBe("比特币交易价格为97,123.45美元"),
      )
      try {
        // React keeps a lone string child as one text node and sets its nodeValue.
        const rerender = (value: string) => {
          text.nodeValue = `Bitcoin trades at ${value} dollars`
        }
        await changeUpToTheCap(rerender, PRICES_TO_THE_CAP)

        for (const value of PRICES_PAST_THE_CAP) {
          rerender(value)
          await settle()
          expect(ticker.textContent).toBe(`比特币交易价格为${value}美元`)
        }
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(5)
      } finally {
        manager.stop()
      }
    })

    it("keeps the text around a price in its own element when the translation writes the price its own way", async () => {
      mockTranslateTextForPage.mockImplementation(async (html: string) => toGerman(html))
      document.body.innerHTML = `<p id="ticker">Bitcoin trades at <span id="price">97,123.45</span> dollars</p>`
      const ticker = document.getElementById("ticker")!
      const price = document.getElementById("price")!.firstChild as Text
      const manager = await startTranslated(() =>
        expect(ticker.textContent).toBe("Bitcoin wird bei 97.123,45 Dollar gehandelt"),
      )
      try {
        await changeUpToTheCap((value) => {
          price.data = value
        }, PRICES_TO_THE_CAP)
        expect(ticker.textContent).toBe("Bitcoin wird bei 98.000,00 Dollar gehandelt")

        for (const value of PRICES_PAST_THE_CAP) {
          price.data = value
          await settle()
          expect(ticker.textContent).toBe(`Bitcoin wird bei ${value} Dollar gehandelt`)
        }
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(5)
      } finally {
        manager.stop()
      }
    })

    it("keeps the text around a count in its own element when the translation spells the count out", async () => {
      const numerals = "零一二三四五六七八九"
      mockTranslateTextForPage.mockImplementation(async (html: string) =>
        html
          .replace("You have ", "您有")
          .replace(" new messages", "条新消息")
          .replace(/>(\d)</, (_, digit: string) => `>${numerals[Number(digit)]}<`),
      )
      document.body.innerHTML = `<p id="inbox">You have <b id="count">1</b> new messages</p>`
      const inbox = document.getElementById("inbox")!
      const count = document.getElementById("count")!.firstChild as Text
      const manager = await startTranslated(() => expect(inbox.textContent).toBe("您有一条新消息"))
      try {
        await changeUpToTheCap(
          (value) => {
            count.data = value
          },
          ["2", "3", "4", "5"],
        )
        expect(inbox.textContent).toBe("您有五条新消息")

        for (const value of ["6", "7"]) {
          count.data = value
          await settle()
          expect(inbox.textContent).toBe(`您有${value}条新消息`)
        }
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(5)
      } finally {
        manager.stop()
      }
    })

    it("keeps the paragraph before a blank line when the one after it can't take the new number", async () => {
      mockTranslateTextForPage.mockImplementation(async (html: string) => toGerman(html))
      // React renders {intro}{"\n\n"}Bitcoin trades at {price} dollars as text nodes side by
      // side, and pre-wrap makes the blank line a paragraph break: two units, one swap each,
      // with no element between their text nodes.
      document.body.innerHTML = `<div id="box" style="white-space: pre-wrap"></div>`
      const box = document.getElementById("box")!
      const price = document.createTextNode("97,123.45")
      box.append("Intro paragraph text here.", "\n\n", "Bitcoin trades at ", price, " dollars")
      const shows = (second: string) => () =>
        expect(box.textContent).toBe(`Einleitungsabsatz steht hier.\n\n${second}`)
      const manager = await startTranslated(shows("Bitcoin wird bei 97.123,45 Dollar gehandelt"))
      try {
        for (const value of PRICES_TO_THE_CAP) {
          price.data = value
          await vi.waitFor(shows(`Bitcoin wird bei ${toGermanNumber(value)} Dollar gehandelt`))
          await settle()
        }
        const sent = mockTranslateTextForPage.mock.calls.length

        for (const value of PRICES_PAST_THE_CAP) {
          price.data = value
          await settle()
          shows(`Bitcoin trades at ${value} dollars`)()
        }
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(sent)
      } finally {
        manager.stop()
      }
    })

    it("puts the translation into the text node the site sets with textContent, with the new number", async () => {
      mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
      document.body.innerHTML = `<p id="ticker">Bitcoin trades at 97,123.45 dollars</p>`
      const ticker = document.getElementById("ticker")!
      const manager = await startTranslated(() =>
        expect(ticker.textContent).toBe("比特币交易价格为97,123.45美元"),
      )
      try {
        // Vue updates an element whose only child is text this way; so do innerHTML and
        // jQuery's .text(). The text node the swap wrote is replaced every time.
        const rerender = (value: string) => {
          ticker.textContent = `Bitcoin trades at ${value} dollars`
        }
        await changeUpToTheCap(rerender, PRICES_TO_THE_CAP)
        expect(ticker.textContent).toBe("比特币交易价格为98,000.00美元")

        for (const value of PRICES_PAST_THE_CAP) {
          rerender(value)
          await settle()
          expect(ticker.textContent).toBe(`比特币交易价格为${value}美元`)
        }
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(5)

        // New words still go to the provider.
        mockTranslateTextForPage.mockImplementation(async () => "比特币跌至95,000.00美元")
        ticker.textContent = "Bitcoin falls to 95,000.00 dollars"
        await vi.waitFor(() => expect(ticker.textContent).toBe("比特币跌至95,000.00美元"))
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(6)
        expect(mockTranslateTextForPage.mock.lastCall?.[0]).toBe(
          "Bitcoin falls to 95,000.00 dollars",
        )
      } finally {
        manager.stop()
      }
    })

    it("puts the translation into a paragraph the site rewrites whole with innerHTML", async () => {
      mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
      document.body.innerHTML = `<p id="ticker">Bitcoin trades at <b>97,123.45</b> dollars</p>`
      const ticker = document.getElementById("ticker")!
      const manager = await startTranslated(() =>
        expect(ticker.textContent).toBe("比特币交易价格为97,123.45美元"),
      )
      try {
        // Every node the swap wrote is replaced, by ones of the same shape.
        const rerender = (value: string) => {
          ticker.innerHTML = `Bitcoin trades at <b>${value}</b> dollars`
        }
        await changeUpToTheCap(rerender, PRICES_TO_THE_CAP)

        for (const value of PRICES_PAST_THE_CAP) {
          rerender(value)
          await settle()
          expect(ticker.querySelector("b")!.textContent).toBe(value)
          expect(ticker.textContent).toBe(`比特币交易价格为${value}美元`)
        }
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(5)
      } finally {
        manager.stop()
      }
    })

    for (const { order, delayMs } of [
      { order: "before the paragraph's pass lands", delayMs: 0 },
      // A translation from the cache lands in the same frame.
      { order: "after the paragraph's pass has landed", delayMs: 40 },
    ]) {
      it(`keeps the translation when the site puts a new element in place of the price, reported ${order}`, async () => {
        mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
        document.body.innerHTML = `<p id="ticker">Bitcoin trades at <span>97,123.45</span> dollars</p>`
        const ticker = document.getElementById("ticker")!
        const manager = await startTranslated(() =>
          expect(ticker.textContent).toBe("比特币交易价格为97,123.45美元"),
        )
        try {
          // React re-mounts <span key={price}>, often to restart a flash animation. The new
          // span is observed as a unit of its own, and by the time it is reported the
          // paragraph's swap can have its text: from that pass, or taken in at the cap.
          reportDelayMs = delayMs
          const remount = (value: string) => {
            const next = document.createElement("span")
            next.textContent = value
            ticker.querySelector("span")!.replaceWith(next)
          }
          await changeUpToTheCap(remount, PRICES_TO_THE_CAP)
          expect(ticker.textContent).toBe("比特币交易价格为98,000.00美元")

          for (const value of PRICES_PAST_THE_CAP) {
            remount(value)
            await settle()
            expect(ticker.textContent).toBe(`比特币交易价格为${value}美元`)
          }
          expect(mockTranslateTextForPage).toHaveBeenCalledTimes(5)
        } finally {
          manager.stop()
        }
      })
    }

    it("puts the translation back when a timer sets the same text again", async () => {
      mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
      document.body.innerHTML = `<p id="ticker">Bitcoin trades at 97,123.45 dollars</p>`
      const ticker = document.getElementById("ticker")!
      const manager = await startTranslated(() =>
        expect(ticker.textContent).toBe("比特币交易价格为97,123.45美元"),
      )
      try {
        const rerender = (value: string) => {
          ticker.textContent = `Bitcoin trades at ${value} dollars`
        }
        await changeUpToTheCap(rerender, PRICES_TO_THE_CAP)

        // A page that polls sets its text every time, whether or not the price moved.
        for (const value of ["97,555.55", "97,555.55", "97,555.55"]) {
          rerender(value)
          await settle()
          expect(ticker.textContent).toBe("比特币交易价格为97,555.55美元")
        }
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(5)
      } finally {
        manager.stop()
      }
    })

    it("puts the new number into the translation when the site replaces the blanked number node", async () => {
      mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
      // React renders `Bitcoin trades at {price} dollars` as three adjacent text nodes; the
      // swap puts the translation in the first and blanks the other two.
      document.body.innerHTML = `<p id="ticker"></p>`
      const ticker = document.getElementById("ticker")!
      let price = document.createTextNode("97,123.45")
      const unit = document.createTextNode(" dollars")
      ticker.append(document.createTextNode("Bitcoin trades at "), price, unit)
      const manager = await startTranslated(() =>
        expect(ticker.textContent).toBe("比特币交易价格为97,123.45美元"),
      )
      try {
        // A keyed fragment around the price takes the old node out and puts a new one in.
        const remount = (value: string) => {
          const next = document.createTextNode(value)
          price.remove()
          ticker.insertBefore(next, unit)
          price = next
        }
        await changeUpToTheCap(remount, PRICES_TO_THE_CAP)
        expect(ticker.textContent).toBe("比特币交易价格为98,000.00美元")

        for (const value of PRICES_PAST_THE_CAP) {
          remount(value)
          await settle()
          expect(ticker.textContent).toBe(`比特币交易价格为${value}美元`)
        }
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(5)
      } finally {
        manager.stop()
      }
    })

    for (const { words, addWords, partly, whole } of [
      {
        words: "words written into the price's own element",
        addWords: (_ticker: HTMLElement, price: Text) => (value: string) => {
          price.data = `${value} (record high)`
        },
        partly: (value: string) => `比特币交易价格为${value} (record high)美元`,
        whole: (value: string) => `比特币交易价格为${value}（历史新高）美元`,
      },
      {
        // React renders {isRecord && " (record high)"} after other text as a node it adds.
        words: "words added in a text node of their own",
        addWords: (ticker: HTMLElement, price: Text) => {
          ticker.append(" (record high)")
          return (value: string) => {
            price.data = value
          }
        },
        partly: (value: string) => `比特币交易价格为${value}美元 (record high)`,
        whole: (value: string) => `比特币交易价格为${value}美元（历史新高）`,
      },
    ]) {
      for (const { loss, fails } of [
        { loss: "a newer price overtook their pass", fails: false },
        { loss: "their pass failed", fails: true },
      ]) {
        it(`sends ${words} again when ${loss}`, async () => {
          mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
          document.body.innerHTML = `<p id="ticker">Bitcoin trades at <span id="price">97,123.45</span> dollars</p>`
          const ticker = document.getElementById("ticker")!
          const price = document.getElementById("price")!.firstChild as Text
          const realNow = Date.now.bind(Date)
          const clock = vi.spyOn(Date, "now")
          const manager = await startTranslated(() =>
            expect(ticker.textContent).toBe("比特币交易价格为97,123.45美元"),
          )
          try {
            await changeUpToTheCap((value) => {
              price.data = value
            }, PRICES_TO_THE_CAP)

            // The words go to the provider, but nothing comes of it: the answer arrives after
            // the next price and is dropped, or there is none.
            let answer = () => {}
            mockTranslateTextForPage.mockImplementationOnce(async (source: string) => {
              if (fails) throw new Error("provider down")
              await new Promise<void>((resolve) => {
                answer = resolve
              })
              return toChinese(source)
            })
            const tick = addWords(ticker, price)
            tick("98,000.01")
            await vi.waitFor(() => expect(mockTranslateTextForPage).toHaveBeenCalledTimes(6))
            await settle()
            tick("99,999.99")
            await settle()
            answer()

            // The site left what the swap translated as it was, so that goes back, and the
            // paragraph is past the cap: only its numbers differ from the text last sent.
            await vi.waitFor(() => expect(ticker.textContent).toBe(partly("99,999.99")))
            tick("99,999.98")
            await settle()
            expect(ticker.textContent).toBe(partly("99,999.98"))
            expect(mockTranslateTextForPage).toHaveBeenCalledTimes(6)

            // The words still have no translation, so it goes again a minute after that pass.
            clock.mockImplementation(() => realNow() + 60_000)
            tick("99,999.97")
            await vi.waitFor(() => expect(ticker.textContent).toBe(whole("99,999.97")))
            expect(mockTranslateTextForPage).toHaveBeenCalledTimes(7)
          } finally {
            clock.mockRestore()
            manager.stop()
          }
        })
      }
    }

    it("sends nothing more for a word the site adds inside the price, once that has a translation of its own", async () => {
      mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
      document.body.innerHTML = `<p id="ticker">Bitcoin trades at <span id="price">97,123.45</span> dollars</p>`
      const ticker = document.getElementById("ticker")!
      const priceElement = document.getElementById("price")!
      const price = priceElement.firstChild as Text
      const realNow = Date.now.bind(Date)
      const clock = vi.spyOn(Date, "now")
      const manager = await startTranslated(() =>
        expect(ticker.textContent).toBe("比特币交易价格为97,123.45美元"),
      )
      try {
        await changeUpToTheCap((value) => {
          price.data = value
        }, PRICES_TO_THE_CAP)

        // An element the site adds is walked as a unit of its own. Its swap lands first and
        // changes the text under the paragraph's pass for the new word, which is dropped.
        let answer = () => {}
        mockTranslateTextForPage.mockImplementation(async (source: string) => {
          if (source.includes("Bitcoin")) {
            await new Promise<void>((resolve) => {
              answer = resolve
            })
          }
          return toChinese(source).replace("today", "今日")
        })
        const word = document.createElement("em")
        word.textContent = " today"
        priceElement.append(word)
        await vi.waitFor(() => expect(word.textContent).toBe(" 今日"))
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(7)
        answer()
        await settle()

        price.data = "99,999.99"
        await vi.waitFor(() =>
          expect(ticker.textContent).toBe("比特币交易价格为99,999.99 今日美元"),
        )

        // The word is translated, in its own swap: no retry is due a minute on.
        clock.mockImplementation(() => realNow() + 60_000)
        price.data = "99,999.98"
        await settle()
        expect(ticker.textContent).toBe("比特币交易价格为99,999.98 今日美元")
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(7)
      } finally {
        clock.mockRestore()
        manager.stop()
      }
    })

    it("sends nothing more when a sign that stands apart from its number flips", async () => {
      mockTranslateTextForPage.mockImplementation(async (html: string) =>
        html.replace("Bitcoin is ", "比特币").replace(" today", "（今日）"),
      )
      document.body.innerHTML = `<p id="ticker">Bitcoin is <span id="change">+$1.23</span> today</p>`
      const ticker = document.getElementById("ticker")!
      const change = document.getElementById("change")!.firstChild as Text
      const realNow = Date.now.bind(Date)
      const clock = vi.spyOn(Date, "now")
      const manager = await startTranslated(() =>
        expect(ticker.textContent).toBe("比特币+$1.23（今日）"),
      )
      try {
        await changeUpToTheCap(
          (value) => {
            change.data = value
          },
          ["+$1.31", "+$1.07", "+$2.10", "+$1.99"],
        )

        // The cap takes a sign for part of the number wherever it stands, so only the
        // number has changed, and the swap has every word: no retry is due a minute on.
        clock.mockImplementation(() => realNow() + 60_000)
        change.data = "-$0.87"
        await settle()
        expect(ticker.textContent).toBe("比特币-$0.87（今日）")
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(5)
      } finally {
        clock.mockRestore()
        manager.stop()
      }
    })

    for (const { name, build } of [
      {
        name: "a text node the site rewrites in place",
        build: (ticker: HTMLElement) => {
          ticker.textContent = "Bitcoin's 24-hour change is +$1.23 today"
          const text = ticker.firstChild as Text
          return (value: string) => {
            text.nodeValue = `Bitcoin's 24-hour change is ${value} today`
          }
        },
      },
      {
        // React renders `…change is {change} today` as three text nodes side by side.
        name: "a text node of its own beside the words",
        build: (ticker: HTMLElement) => {
          const change = document.createTextNode("+$1.23")
          ticker.append("Bitcoin's 24-hour change is ", change, " today")
          return (value: string) => {
            change.data = value
          }
        },
      },
    ]) {
      it(`writes a flipped sign that stands apart from its number into the translation, in ${name}`, async () => {
        mockTranslateTextForPage.mockImplementation(async (source: string) =>
          source
            .replace("Bitcoin's 24-hour change is ", "比特币24小时涨跌为")
            .replace(" today", "（今日）"),
        )
        document.body.innerHTML = `<p id="ticker"></p>`
        const ticker = document.getElementById("ticker")!
        const setChange = build(ticker)
        const manager = await startTranslated(() =>
          expect(ticker.textContent).toBe("比特币24小时涨跌为+$1.23（今日）"),
        )
        try {
          await changeUpToTheCap(setChange, ["+$1.31", "+$1.07", "+$2.10", "+$1.99"])

          // The cap takes the sign for part of the number, so the write-back has to as well:
          // the figure is in text the swap wrote. The hyphen of 24-hour is no sign.
          for (const value of ["-$0.87", "+$0.10", "-$0.20"]) {
            setChange(value)
            await settle()
            expect(ticker.textContent).toBe(`比特币24小时涨跌为${value}（今日）`)
          }
          expect(mockTranslateTextForPage).toHaveBeenCalledTimes(5)
        } finally {
          manager.stop()
        }
      })
    }

    it("sends nothing more for a price that grew a digit, though the pass for it was lost", async () => {
      mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
      document.body.innerHTML = `<p id="ticker">Bitcoin trades at <span id="price">97,123.45</span> dollars</p>`
      const ticker = document.getElementById("ticker")!
      const price = document.getElementById("price")!.firstChild as Text
      const realNow = Date.now.bind(Date)
      const clock = vi.spyOn(Date, "now")
      const manager = await startTranslated(() =>
        expect(ticker.textContent).toBe("比特币交易价格为97,123.45美元"),
      )
      try {
        await changeUpToTheCap((value) => {
          price.data = value
        }, PRICES_TO_THE_CAP)

        // A longer number counts as a change to the words, so it is sent. The answer
        // arrives after the next price and is dropped.
        let answer = () => {}
        mockTranslateTextForPage.mockImplementationOnce(async (source: string) => {
          await new Promise<void>((resolve) => {
            answer = resolve
          })
          return toChinese(source)
        })
        price.data = "100,000.00"
        await vi.waitFor(() => expect(mockTranslateTextForPage).toHaveBeenCalledTimes(6))
        await settle()
        price.data = "100,000.01"
        await settle()
        answer()
        await vi.waitFor(() => expect(ticker.textContent).toBe("比特币交易价格为100,000.01美元"))

        // The swap from before still has every word, so no retry is due a minute on.
        clock.mockImplementation(() => realNow() + 60_000)
        price.data = "100,000.02"
        await settle()
        expect(ticker.textContent).toBe("比特币交易价格为100,000.02美元")
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(6)
      } finally {
        clock.mockRestore()
        manager.stop()
      }
    })

    it("sends nothing more when a paragraph beside it, across a blank line, was left untranslated", async () => {
      mockTranslateTextForPage.mockImplementation(async (html: string) => toChinese(html))
      // The pair's name comes back from the provider as it went, so it gets no swap: words
      // directly in the container that no swap covers, and none the site has added.
      document.body.innerHTML = `<div id="box" style="white-space: pre-wrap"></div>`
      const box = document.getElementById("box")!
      const price = document.createTextNode("97,123.45")
      box.append(
        "Intro paragraph text here.",
        "\n\n",
        "BTC/USD",
        "\n\n",
        "Bitcoin trades at ",
        price,
        " dollars",
      )
      const shows = (value: string) => () =>
        expect(box.textContent).toBe(`这里是介绍段落。\n\nBTC/USD\n\n比特币交易价格为${value}美元`)
      const realNow = Date.now.bind(Date)
      const clock = vi.spyOn(Date, "now")
      const manager = await startTranslated(shows("97,123.45"))
      try {
        for (const value of PRICES_TO_THE_CAP) {
          price.data = value
          await vi.waitFor(shows(value))
          await settle()
        }
        const sent = mockTranslateTextForPage.mock.calls.length

        // A minute on it is still shown whole, so no retry is due.
        clock.mockImplementation(() => realNow() + 60_000)
        for (const value of PRICES_PAST_THE_CAP) {
          price.data = value
          await settle()
          shows(value)()
        }
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(sent)
      } finally {
        clock.mockRestore()
        manager.stop()
      }
    })

    for (const { name, unit, translated, site } of [
      {
        name: "a number node the swap blanked",
        unit: (price: Text) => ["Bitcoin trades at ", price, " dollars"],
        translated: (value: string) => `比特币交易价格为${value}美元`,
        site: (value: string) => `Bitcoin trades at ${value} dollars`,
      },
      {
        name: "the node the swap put the sentence in",
        unit: (price: Text) => [price, " dollars buys one Bitcoin"],
        translated: (value: string) => `${value}美元可购买一枚比特币`,
        site: (value: string) => `${value} dollars buys one Bitcoin`,
      },
    ]) {
      it(`shows the site's text for a blank-line paragraph when the site replaces ${name}`, async () => {
        mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
        // Two blank-line units, so two swaps in the container, and neither can take a node
        // the site puts in place of one of its own.
        document.body.innerHTML = `<div id="box" style="white-space: pre-wrap"></div>`
        const box = document.getElementById("box")!
        let price = document.createTextNode("97,123.45")
        box.append("Intro paragraph text here.", "\n\n", ...unit(price))
        const shows = (second: string) => () =>
          expect(box.textContent).toBe(`这里是介绍段落。\n\n${second}`)
        const manager = await startTranslated(shows(translated("97,123.45")))
        try {
          // A keyed fragment around the price takes the old node out and puts a new one in.
          const remount = (value: string) => {
            const next = document.createTextNode(value)
            price.replaceWith(next)
            price = next
          }
          for (const value of PRICES_TO_THE_CAP) {
            remount(value)
            await vi.waitFor(shows(translated(value)))
            await settle()
          }
          const sent = mockTranslateTextForPage.mock.calls.length

          // Not the old sentence with the live price after it, nor the price alone.
          for (const value of PRICES_PAST_THE_CAP) {
            remount(value)
            await settle()
            shows(site(value))()
          }
          expect(mockTranslateTextForPage).toHaveBeenCalledTimes(sent)
        } finally {
          manager.stop()
        }
      })
    }
  })

  describe("while Built-in AI refuses", () => {
    const builtInAiConfig = {
      ...DEFAULT_CONFIG,
      pageTranslation: {
        ...DEFAULT_CONFIG.pageTranslation,
        mode: "translationOnly",
        providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID,
      },
    }

    beforeEach(() => {
      mockGetLocalConfig.mockResolvedValue(builtInAiConfig)
    })

    /** Signed out: the hold starts, and no upgrade prompt opens. */
    function refuse(): void {
      reportPageTranslationRequestFailed(Object.assign(new Error("x"), { code: "UNAUTHORIZED" }))
    }

    for (const { name, html, change } of [
      {
        name: "the site rewrites the price in its own element",
        html: `<p id="ticker">Bitcoin trades at <span id="price">97,123.45</span> dollars</p>`,
        change: (ticker: HTMLElement, value: string) => {
          ;(ticker.querySelector("#price")!.firstChild as Text).data = value
        },
      },
      {
        name: "the site sets the paragraph's text with textContent",
        html: `<p id="ticker">Bitcoin trades at 97,123.45 dollars</p>`,
        change: (ticker: HTMLElement, value: string) => {
          ticker.textContent = `Bitcoin trades at ${value} dollars`
        },
      },
    ]) {
      it(`shows the site's text when ${name}, and sends the paragraph once the reader is back`, async () => {
        // The translation shows the price as the site wrote it, so past the number cap the
        // new price would be written into it. A refusal takes it down all the same.
        mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
        document.body.innerHTML = html
        const ticker = document.getElementById("ticker")!
        const visibilityState = vi.spyOn(document, "visibilityState", "get")
        const manager = await startTranslated(() =>
          expect(ticker.textContent).toBe("比特币交易价格为97,123.45美元"),
        )
        try {
          refuse()
          for (const value of PRICES_PAST_THE_CAP) {
            change(ticker, value)
            await settle()
            expect(ticker.textContent).toBe(`Bitcoin trades at ${value} dollars`)
          }
          expect(mockTranslateTextForPage).toHaveBeenCalledOnce()

          for (const state of ["hidden", "visible"] as const) {
            visibilityState.mockReturnValue(state)
            document.dispatchEvent(new Event("visibilitychange"))
          }
          await vi.waitFor(() => expect(ticker.textContent).toBe("比特币交易价格为96,001.02美元"))
          await settle()
          expect(mockTranslateTextForPage).toHaveBeenCalledTimes(2)
        } finally {
          visibilityState.mockRestore()
          manager.stop()
        }
      })
    }

    it("puts a capped translation back without a request once the reader is back", async () => {
      mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
      document.body.innerHTML = `<p id="ticker">Bitcoin trades at 97,123.45 dollars</p>`
      const ticker = document.getElementById("ticker")!
      const text = ticker.firstChild as Text
      const visibilityState = vi.spyOn(document, "visibilityState", "get")
      const manager = await startTranslated(() =>
        expect(ticker.textContent).toBe("比特币交易价格为97,123.45美元"),
      )
      try {
        const rerender = (value: string) => {
          text.nodeValue = `Bitcoin trades at ${value} dollars`
        }
        await changeUpToTheCap(rerender, PRICES_TO_THE_CAP)

        refuse()
        rerender("97,555.55")
        await settle()
        expect(ticker.textContent).toBe("Bitcoin trades at 97,555.55 dollars")

        // The swap is still there to take the new number, as it does past the cap.
        for (const state of ["hidden", "visible"] as const) {
          visibilityState.mockReturnValue(state)
          document.dispatchEvent(new Event("visibilitychange"))
        }
        await vi.waitFor(() => expect(ticker.textContent).toBe("比特币交易价格为97,555.55美元"))
        await settle()
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(5)
      } finally {
        visibilityState.mockRestore()
        manager.stop()
      }
    })

    for (const { name, providerId } of [
      { name: "a machine translator", providerId: GOOGLE_TRANSLATE_PROVIDER_ID },
      { name: "another Built-in AI model", providerId: getBuiltInAiProviderId("another-model") },
    ]) {
      it(`sends held paragraphs again once the reader has picked ${name}`, async () => {
        mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
        document.body.innerHTML = `<p id="first">Bitcoin trades at <span>97,123.45</span> dollars</p><p id="second">Bitcoin trades at <span>1,234.56</span> dollars</p>`
        const first = document.getElementById("first")!
        const second = document.getElementById("second")!
        const price = (paragraph: HTMLElement) =>
          paragraph.querySelector("span")!.firstChild as Text
        const manager = await startTranslated(() => {
          expect(first.textContent).toBe("比特币交易价格为97,123.45美元")
          expect(second.textContent).toBe("比特币交易价格为1,234.56美元")
        })
        try {
          refuse()
          price(first).data = "97,555.55"
          await settle()
          expect(first.textContent).toBe("Bitcoin trades at 97,555.55 dollars")
          expect(mockTranslateTextForPage).toHaveBeenCalledTimes(2)

          // The popup's provider picker writes the config, and nothing tells the page. The
          // next paragraph to change finds the other provider, and the held one goes with it.
          mockGetLocalConfig.mockResolvedValue({
            ...builtInAiConfig,
            pageTranslation: { ...builtInAiConfig.pageTranslation, providerId },
          })
          price(second).data = "1,300.00"
          await vi.waitFor(() => {
            expect(first.textContent).toBe("比特币交易价格为97,555.55美元")
            expect(second.textContent).toBe("比特币交易价格为1,300.00美元")
          })
          expect(mockTranslateTextForPage).toHaveBeenCalledTimes(4)
        } finally {
          manager.stop()
        }
      })
    }

    it("holds nothing on a machine translator when a Built-in AI request from before the switch is refused", async () => {
      mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
      document.body.innerHTML = `<p id="ticker">Bitcoin trades at <span id="price">97,123.45</span> dollars</p>`
      const ticker = document.getElementById("ticker")!
      const price = document.getElementById("price")!.firstChild as Text
      const manager = await startTranslated(() =>
        expect(ticker.textContent).toBe("比特币交易价格为97,123.45美元"),
      )
      try {
        refuse()
        mockGetLocalConfig.mockResolvedValue({
          ...builtInAiConfig,
          pageTranslation: {
            ...builtInAiConfig.pageTranslation,
            providerId: GOOGLE_TRANSLATE_PROVIDER_ID,
          },
        })
        price.data = "97,555.55"
        await vi.waitFor(() => expect(mockTranslateTextForPage).toHaveBeenCalledTimes(2))
        await settle()

        // A request made before the switch is still Built-in AI's, and its refusal comes
        // now. The queue also hands that refusal to the requests waiting behind it.
        for (const [index, value] of ["96,001.02", "96,001.03"].entries()) {
          refuse()
          price.data = value
          await vi.waitFor(() => expect(mockTranslateTextForPage).toHaveBeenCalledTimes(3 + index))
          await settle()
          expect(ticker.textContent).toBe(`比特币交易价格为${value}美元`)
        }
      } finally {
        manager.stop()
      }
    })

    it("sends words whose pass was refused once the reader is back", async () => {
      mockTranslateTextForPage.mockImplementation(async (source: string) => toChinese(source))
      document.body.innerHTML = `<p id="ticker">Bitcoin trades at <span id="price">97,123.45</span> dollars</p>`
      const ticker = document.getElementById("ticker")!
      const price = document.getElementById("price")!.firstChild as Text
      const visibilityState = vi.spyOn(document, "visibilityState", "get")
      const realNow = Date.now.bind(Date)
      const clock = vi.spyOn(Date, "now")
      const manager = await startTranslated(() =>
        expect(ticker.textContent).toBe("比特币交易价格为97,123.45美元"),
      )
      try {
        await changeUpToTheCap((value) => {
          price.data = value
        }, PRICES_TO_THE_CAP)

        mockTranslateTextForPage.mockImplementationOnce(async () => {
          refuse()
          throw new Error("refused")
        })
        price.data = "98,000.01 (record high)"
        await vi.waitFor(() => expect(mockTranslateTextForPage).toHaveBeenCalledTimes(6))
        await settle()
        price.data = "99,999.99 (record high)"
        await settle()
        expect(ticker.textContent).toBe("Bitcoin trades at 99,999.99 (record high) dollars")

        // Upgrading took more than a minute. Only the price differs from the text last sent,
        // but that pass was the refused one: the swap doesn't have the words.
        clock.mockImplementation(() => realNow() + 60_000)
        for (const state of ["hidden", "visible"] as const) {
          visibilityState.mockReturnValue(state)
          document.dispatchEvent(new Event("visibilitychange"))
        }
        await vi.waitFor(() =>
          expect(ticker.textContent).toBe("比特币交易价格为99,999.99（历史新高）美元"),
        )
        expect(mockTranslateTextForPage).toHaveBeenCalledTimes(7)
      } finally {
        clock.mockRestore()
        visibilityState.mockRestore()
        manager.stop()
      }
    })
  })
})
