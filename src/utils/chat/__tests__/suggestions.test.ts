import type { ChatSuggestionContext } from "../suggestions"
import { describe, expect, it } from "vitest"
import {
  CHAT_SUGGESTIONS_SHOWN,
  chatPageKind,
  pickChatSuggestions,
  selectedTerm,
} from "../suggestions"

const context = (overrides: Partial<ChatSuggestionContext>): ChatSuggestionContext => ({
  page: null,
  selection: "",
  highlightedWords: 0,
  signedIn: false,
  ...overrides,
})

const idsFor = (overrides: Partial<ChatSuggestionContext>) =>
  pickChatSuggestions(context(overrides)).map(({ id }) => id)

describe("pickChatSuggestions", () => {
  it.each<[string, Partial<ChatSuggestionContext>, string[]]>([
    [
      "a video page",
      { page: "video", signedIn: true },
      ["summarizeVideo", "videoWords", "quizVideo", "quizSavedWords"],
    ],
    [
      "another page",
      { page: "page", signedIn: true },
      ["summarizePage", "pageWords", "quizPage", "quizSavedWords"],
    ],
    [
      "a word selected",
      { page: "page", selection: "ubiquitous", signedIn: true },
      ["defineTerm", "saveTerm", "summarizePage", "pageWords"],
    ],
    [
      "a word selected, signed out",
      { page: "page", selection: "ubiquitous" },
      ["defineTerm", "summarizePage", "pageWords", "quizPage"],
    ],
    [
      "a passage selected",
      { page: "video", selection: "The goliath frog is the largest frog alive today." },
      ["explainSelection", "simplifySelection", "summarizeVideo", "videoWords"],
    ],
    ["no page Chat can read, signed in", { signedIn: true }, ["quizSavedWords"]],
    ["no page Chat can read, signed out", {}, []],
    [
      "a page with words annotated",
      { page: "page", highlightedWords: 6, signedIn: true },
      ["saveHighlights", "explainHighlights", "quizHighlights", "summarizePage"],
    ],
    [
      "a page with words annotated, signed out",
      { page: "page", highlightedWords: 6 },
      ["explainHighlights", "quizHighlights", "summarizePage", "pageWords"],
    ],
    [
      "a word selected on a page with words annotated",
      { page: "page", selection: "ubiquitous", highlightedWords: 2, signedIn: true },
      ["defineTerm", "saveTerm", "saveHighlights", "explainHighlights"],
    ],
  ])("on %s", (_, overrides, ids) => {
    expect(idsFor(overrides)).toEqual(ids)
  })

  it(`shows at most ${CHAT_SUGGESTIONS_SHOWN}`, () => {
    expect(
      pickChatSuggestions(context({ page: "page", selection: "frog", signedIn: true })),
    ).toHaveLength(CHAT_SUGGESTIONS_SHOWN)
  })

  it("names one annotated word apart from several", () => {
    const texts = (highlightedWords: number) =>
      pickChatSuggestions(context({ highlightedWords, signedIn: true }))
        .slice(0, 3)
        .map(({ text }) => text)
    expect(texts(1)).toEqual([
      "sidePanel.chat.suggestions.saveHighlightsOne",
      "sidePanel.chat.suggestions.explainHighlightsOne",
      "sidePanel.chat.suggestions.quizHighlightsOne",
    ])
    expect(texts(6)).toEqual([
      "sidePanel.chat.suggestions.saveHighlightsOther",
      "sidePanel.chat.suggestions.explainHighlightsOther",
      "sidePanel.chat.suggestions.quizHighlightsOther",
    ])
  })

  it("sends a suggestion as its text says", () => {
    expect(pickChatSuggestions(context({ page: "video" }))[0]).toEqual({
      id: "summarizeVideo",
      text: "sidePanel.chat.suggestions.summarizeVideo",
    })
  })
})

describe("selectedTerm", () => {
  it.each([
    ["ubiquitous", "ubiquitous"],
    ["  take off  ", "take off"],
    ["state of the art", null],
    ["U.S.", "U.S."],
    ["人工智能", "人工智能"],
    ["食べる", "食べる"],
    ["我今天在公园里看到了一只很大的青蛙", null],
    ["The goliath frog is the largest frog alive today.", null],
    ["two\nlines", null],
    ["a".repeat(41), null],
    ["", null],
    ["…", null],
  ])("%j is %j", (selection, term) => {
    expect(selectedTerm(selection)).toBe(term)
  })
})

describe("chatPageKind", () => {
  it("tells a video page from any other", () => {
    expect(chatPageKind("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("video")
    expect(chatPageKind("https://www.youtube.com/")).toBe("page")
    expect(chatPageKind("https://en.wikipedia.org/wiki/Goliath_frog")).toBe("page")
  })
})
