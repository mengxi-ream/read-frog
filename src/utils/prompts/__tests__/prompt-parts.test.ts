import { describe, expect, it } from "vitest"
import { replacePromptTokens, sumPromptPartChars } from "../prompt-parts"

describe("replacePromptTokens", () => {
  it("replaces every token and counts what went in by part", () => {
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

  it("puts a value in as it is, `$` patterns and all", () => {
    // A replacement string would read `$$` as `$` and `$&` as the token itself.
    const value = "Pay $$ for $& and $' or $`"
    const result = replacePromptTokens("[{{input}}]", [
      { token: "{{input}}", value, part: "content" },
    ])

    expect(result.text).toBe(`[${value}]`)
    expect(result.contentChars).toBe(value.length)
  })

  it("never reads a value it put in for tokens (Featurebase #4434)", () => {
    // A paragraph about prompt variables, translated on a page with a title.
    const paragraph = "Use {{title}} and {{content}} in a prompt, or {{lang}}."
    const result = replacePromptTokens("To {{lang}}: {{input}}\nTitle: {{title}}", [
      { token: "{{lang}}", value: "French" },
      { token: "{{input}}", value: paragraph, part: "content" },
      { token: "{{title}}", value: "Frogs {{content}}", part: "context" },
      { token: "{{content}}", value: "The whole page", part: "context" },
    ])

    expect(result.text).toBe(`To French: ${paragraph}\nTitle: Frogs {{content}}`)
    expect(result).toMatchObject({
      contentChars: paragraph.length,
      contextChars: "Frogs {{content}}".length,
    })
  })

  it("puts in the first value given for a token named twice", () => {
    expect(
      replacePromptTokens("{{input}}", [
        { token: "{{input}}", value: "first", part: "content" },
        { token: "{{input}}", value: "second", part: "context" },
      ]),
    ).toEqual({ text: "first", contextChars: 0, contentChars: 5 })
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
