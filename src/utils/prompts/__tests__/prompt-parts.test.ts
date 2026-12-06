import { describe, expect, it } from "vitest"
import { replacePromptTokens, sumPromptPartChars } from "../prompt-parts"

describe("replacePromptTokens", () => {
  it("replaces as a replaceAll chain does and counts what went in by part", () => {
    const template = "To {{lang}}: {{input}}\nTitle: {{title}} ({{title}})"
    const result = replacePromptTokens(template, [
      { token: "{{lang}}", value: "French" },
      { token: "{{input}}", value: "Hello", part: "content" },
      { token: "{{title}}", value: "Frogs", part: "context" },
    ])

    expect(result.text).toBe(
      template
        .replaceAll("{{lang}}", "French")
        .replaceAll("{{input}}", "Hello")
        .replaceAll("{{title}}", "Frogs"),
    )
    expect(result).toMatchObject({ contextChars: 10, contentChars: 5 })
  })

  it("counts the characters a replacement string's `$` patterns put in, not the value's", () => {
    // `$$` goes in as `$` and `$&` as the token itself, as the page text
    // "Pay $$ for $&" would.
    const result = replacePromptTokens("[{{input}}]", [
      { token: "{{input}}", value: "Pay $$ for $&", part: "content" },
    ])

    expect(result.text).toBe("[Pay $ for {{input}}]")
    expect(result.contentChars).toBe("Pay $ for {{input}}".length)
  })

  it("counts nothing for a token the template does not hold", () => {
    expect(
      replacePromptTokens("Translate", [{ token: "{{input}}", value: "Hello", part: "content" }]),
    ).toEqual({ text: "Translate", contextChars: 0, contentChars: 0 })
  })
})

describe("sumPromptPartChars", () => {
  it("adds the parts up", () => {
    expect(
      sumPromptPartChars([
        { contextChars: 1, contentChars: 2 },
        { contextChars: 3, contentChars: 4 },
      ]),
    ).toEqual({ contextChars: 4, contentChars: 6 })
    expect(sumPromptPartChars([])).toEqual({ contextChars: 0, contentChars: 0 })
  })
})
