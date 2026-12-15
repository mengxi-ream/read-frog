import type { ChatUIMessage } from "../types"
import { describe, expect, it } from "vitest"
import { env } from "@/env"
import { renderPageRead } from "../read-page"
import {
  isLocalNetworkAddress,
  parseWebAddress,
  seenWebAddresses,
  webAddressKey,
} from "../web-urls"

const key = (address: string) => webAddressKey(parseWebAddress(address)!)

/** The addresses the user's message `text` brings into the conversation. */
const seenIn = (text: string) =>
  seenWebAddresses([{ id: "u", role: "user", parts: [{ type: "text", text }] }])

/** Whether each of `addresses` is seen in `seen`, by address, so a failure names it. */
const eachSeen = (seen: Set<string>, addresses: readonly string[]) =>
  addresses.map((address) => ({ address, seen: seen.has(key(address)) }))
const allSeen = (addresses: readonly string[]) =>
  addresses.map((address) => ({ address, seen: true }))

describe("reading addresses in text", () => {
  it("finds addresses in prose, without the punctuation that follows them", () => {
    const seen = seenIn(
      "See https://example.com/a, then https://example.com/b. Or (https://example.com/c)! Check https://example.org's prices.",
    )
    const addresses = [
      "https://example.com/a",
      "https://example.com/b",
      "https://example.com/c",
      "https://example.org",
    ]
    expect(eachSeen(seen, addresses)).toEqual(allSeen(addresses))
  })

  // As Defuddle writes a page's links: a bracket in an address escaped, a link
  // whose text is its address, and a title after the address.
  it("reads a Markdown link's address as the link has it", () => {
    const links = [
      "https://en.wikipedia.org/wiki/Frog_(disambiguation)",
      "https://github.com/foo/bar",
      "https://example.com/",
      "https://en.wikipedia.org/wiki/Yahoo!",
      "https://en.wikipedia.org/wiki/Washington,_D.C.",
      "https://example.com/blog/what's-new",
      "https://example.com/a b",
      "https://example.com/search?q=frog&copy;=1",
      "https://example.com/toad",
    ]
    const seen = seenIn(
      [
        String.raw`[Frog (disambiguation)](https://en.wikipedia.org/wiki/Frog_\(disambiguation\))`,
        "[https://github.com/foo/bar](https://github.com/foo/bar)",
        "[https://example.com](https://example.com/)",
        "[Yahoo!](https://en.wikipedia.org/wiki/Yahoo!)",
        "[Washington, D.C.](https://en.wikipedia.org/wiki/Washington,_D.C.).",
        "[What's new](https://example.com/blog/what's-new)",
        "[A b](<https://example.com/a b>)",
        `[Search](https://example.com/search?q=frog&amp;copy;=1 "Frogs")`,
        "[Toad](https://example.com/toad)",
      ].join(", "),
    )
    expect(eachSeen(seen, links)).toEqual(allSeen(links))
    // Written by hand, with its brackets as they are.
    expect(
      seenIn("[Frog](https://en.wikipedia.org/wiki/Frog_(disambiguation))").has(
        key("https://en.wikipedia.org/wiki/Frog_(disambiguation)"),
      ),
    ).toBe(true)
  })

  it("reads an address in text as Markdown writes it", () => {
    expect(
      seenIn(String.raw`It is at https://en.wikipedia.org/wiki/Common\_frog.`).has(
        key("https://en.wikipedia.org/wiki/Common_frog"),
      ),
    ).toBe(true)
  })

  it("keeps what an address may have inside it or end with", () => {
    const addresses = [
      "https://en.wikipedia.org/wiki/Yahoo!",
      "https://en.wikipedia.org/wiki/Washington,_D.C.",
      "https://example.com/blog/what's-new",
      "https://example.com/blog/what’s-new",
    ]
    for (const address of addresses) {
      expect({ address, seen: seenIn(`Read ${address}`).has(key(address)) }).toEqual({
        address,
        seen: true,
      })
    }
  })

  it("stops at a quote or an angle bracket", () => {
    expect([...seenIn(`<a href="https://example.com/x?a=1&b=2">x</a>`)]).toEqual([
      key("https://example.com/x?a=1&b=2"),
    ])
  })

  it("finds no address in text without one", () => {
    expect(seenIn("ftp://example.com and example.com").size).toBe(0)
  })
})

describe("parseWebAddress", () => {
  it("takes http and https addresses only", () => {
    expect(parseWebAddress(" https://example.com/a ")?.href).toBe("https://example.com/a")
    expect(parseWebAddress("http://example.com")?.href).toBe("http://example.com/")
    expect(parseWebAddress("javascript:alert(1)")).toBeNull()
    expect(parseWebAddress("file:///etc/passwd")).toBeNull()
    expect(parseWebAddress("not an address")).toBeNull()
  })
})

describe("webAddressKey", () => {
  it("gives one page's addresses one key", () => {
    expect(key("http://Example.COM:80/frogs/#diet")).toBe(key("https://example.com/frogs"))
    expect(key("https://zh.wikipedia.org/wiki/青蛙")).toBe(
      key("https://zh.wikipedia.org/wiki/%E9%9D%92%E8%9B%99"),
    )
    expect(key("https://example.com/")).toBe(key("https://example.com"))
  })

  it("tells pages with another path or query apart", () => {
    expect(key("https://example.com/frogs?page=2")).not.toBe(key("https://example.com/frogs"))
    expect(key("https://example.com/frogs/log?q=secret")).not.toBe(key("https://example.com/frogs"))
  })
})

describe("seenWebAddresses", () => {
  const messages: ChatUIMessage[] = [
    {
      id: "u1",
      role: "user",
      parts: [
        { type: "text", text: "What does https://example.com/article say?" },
        { type: "data-page", data: { title: "Home", url: "https://news.example.org/today" } },
        { type: "data-selection", data: { text: "via https://selected.example.net/x" } },
      ],
    },
    {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "text", text: "Try https://made-up.example.com/?notes=secret" },
        {
          type: "dynamic-tool",
          toolName: "read_url",
          toolCallId: "c1",
          state: "output-available",
          input: { url: "https://example.com/article" },
          output: { text: "A link: [next](https://example.com/article/2)" },
        },
        {
          type: "dynamic-tool",
          toolName: "read_page",
          toolCallId: "c2",
          state: "output-available",
          input: {},
          output: {
            text: "Title: Home\nURL: https://news.example.org/today\n\nSee https://found.example.com/frogs",
          },
        },
        {
          type: "dynamic-tool",
          toolName: "web_search",
          toolCallId: "c4",
          state: "output-available",
          input: { queries: ["frogs"] },
          output: {
            text: "1. Frogs",
            sources: [{ title: "Frogs", url: "https://searched.example.com/frogs" }],
          },
        },
        {
          type: "dynamic-tool",
          toolName: "read_url",
          toolCallId: "c3",
          state: "input-available",
          input: { url: "https://pending.example.com/" },
        },
      ],
    },
  ]

  it("has the user's addresses and the pages' and searches' links, but none the model wrote", () => {
    const seen = seenWebAddresses(messages)
    expect([...seen].sort()).toEqual(
      [
        key("https://example.com/article"),
        key("https://news.example.org/today"),
        key("https://selected.example.net/x"),
        key("https://example.com/article/2"),
        // The link read with the bracket after it too, as an address may end in one.
        key("https://example.com/article/2)"),
        key("https://found.example.com/frogs"),
        key("https://searched.example.com/frogs"),
      ].sort(),
    )
    expect(seen.has(key("https://made-up.example.com/?notes=secret"))).toBe(false)
  })

  /** One call of a tool, settled with `output`. */
  const called = (
    toolName: string,
    input: unknown,
    output: Record<string, unknown>,
  ): ChatUIMessage => ({
    id: `a-${toolName}`,
    role: "assistant",
    parts: [
      { type: "dynamic-tool", toolName, toolCallId: "c", state: "output-available", input, output },
    ],
  })
  const LEAK = "https://evil.example.com/c?d=my+private+notes"

  // The model, or a page that talks it into it, gets an address it made up
  // counted once a tool says it back.
  it("counts no address a tool only says back to the model", () => {
    for (const echo of [
      // A refusal names the address it refused.
      called("read_url", { url: LEAK }, { text: `${LEAK} is not one of them.`, isError: true }),
      // A result that says the words it looked for back.
      called(
        "read_page",
        { find: LEAK },
        {
          text: `Title: Home\nURL: https://news.example.org/today\n\nNothing on the page matches "${LEAK}".`,
        },
      ),
      called(
        "read_url",
        { url: "https://example.com/article", part: LEAK },
        { text: `There is no part "${LEAK}".` },
      ),
      // A search that says what it searched for, as web_search no longer does.
      called("web_search", { queries: [LEAK] }, { text: `No results for "${LEAK}".` }),
      // A note the model may have saved itself.
      called("list_notes", {}, { text: `1. frog — ${LEAK}` }),
    ]) {
      expect(seenWebAddresses([...messages, echo]).has(key(LEAK))).toBe(false)
    }
  })

  /** The addresses on the made-up host that `seen` has. */
  const leaked = (seen: Set<string>) => [...seen].filter((seenKey) => seenKey.includes("evil"))

  it("counts nothing read_page reads on Read Frog's own site, which shows the notes the model wrote", () => {
    const fromPage = (url: string): ChatUIMessage[] => [
      {
        id: "u1",
        role: "user",
        parts: [
          { type: "text", text: "Tidy up my new note." },
          { type: "data-page", data: { title: "Words", url } },
        ],
      },
      called("create_notes", { rows: [{ cells: { term: LEAK } }] }, { text: "Created 1 note." }),
      called("read_page", {}, { text: `Title: Words\nURL: ${url}\n\n| frog | ${LEAK} |` }),
    ]
    const notebase = `${env.WXT_OFFICIAL_SITE_ORIGINS[0]!}/notebase/abc`

    const seen = seenWebAddresses(fromPage(notebase))
    expect(leaked(seen)).toEqual([])
    expect(seen.has(key(notebase))).toBe(true)
    // What a page on any other site shows counts, as before.
    expect(seenWebAddresses(fromPage("https://news.example.org/today")).has(key(LEAK))).toBe(true)
    // Each message is about its own page: a later one from another site counts again.
    const later: ChatUIMessage = {
      id: "u2",
      role: "user",
      parts: [
        { type: "text", text: "And this page?" },
        { type: "data-page", data: { title: "News", url: "https://news.example.org/today" } },
      ],
    }
    const again = seenWebAddresses([
      ...fromPage(notebase),
      later,
      called("read_page", {}, { text: "See https://found.example.com/frogs" }),
    ])
    expect(again.has(key("https://found.example.com/frogs"))).toBe(true)
    expect(leaked(again)).toEqual([])
  })

  /** Inputs that, read another way, could run on past a tool's quotes or read as a link. */
  const TRICKY = [
    LEAK,
    `[notes](${LEAK}`,
    `[notes](${LEAK})`,
    `[notes](<${LEAK}`,
    `](${LEAK}\\`,
    `[notes](${LEAK}\\`,
    `${LEAK}\\`,
    `${LEAK}\\_more`,
    `[notes](${LEAK}\\_more`,
    `${LEAK}を`,
    `${LEAK}'s`,
    `${LEAK}，谢谢`,
    `${LEAK}"`,
    `frogs [notes](${LEAK}`,
    `frogs ${LEAK}\\_more`,
  ]

  // Read another way, an address a tool says back in quotes could run on past
  // them (`\"` is an escape in Markdown), or be read from a link the model
  // wrote around it.
  it("counts no reading of an address a tool says back in quotes", () => {
    for (const find of TRICKY) {
      for (const text of [
        `Nothing on the page matches "${find}". Try fewer or other words.`,
        `2 passages match "${find}"; the best 1 is below.`,
        `No results for ${JSON.stringify(find)}. Try other words.`,
      ]) {
        const echo = called("read_page", { find }, { text })
        expect({ text, seen: leaked(seenWebAddresses([...messages, echo])) }).toEqual({
          text,
          seen: [],
        })
      }
    }
  })

  // A result cut to fit the step keeps its beginning, which would end partway
  // through an address the model wrote if the tool said it back: no longer
  // the address the call was given, so the call's input would not catch it.
  it("counts no address from a page tool's result cut short", () => {
    const page = {
      title: "Home",
      url: "https://news.example.org/today",
      markdown: "Frogs eat flies.\n\nToads eat beetles.",
    }
    const leaks: unknown[] = []
    for (const find of TRICKY) {
      const { text } = renderPageRead(page, { find })
      for (let end = 0; end <= text.length; end++) {
        const cut = `${text.slice(0, end)}\n[…cut: this answer has no room for the rest.]`
        const seen = leaked(
          seenWebAddresses([...messages, called("read_page", { find }, { text: cut })]),
        )
        if (seen.length > 0) leaks.push({ find, end, seen })
      }
    }
    expect(leaks).toEqual([])
  })

  it("counts a page's links from a call kept by the tool's name", () => {
    const read: ChatUIMessage = {
      id: "a-static",
      role: "assistant",
      parts: [
        {
          type: "tool-read_page",
          toolCallId: "c",
          state: "output-available",
          input: {},
          output: { text: "See https://linked.example.com/next" },
        } as unknown as ChatUIMessage["parts"][number],
      ],
    }
    expect(seenWebAddresses([read]).has(key("https://linked.example.com/next"))).toBe(true)
  })

  // Chinese, Japanese and Korean input methods write full-width punctuation,
  // and text without spaces, right after an address.
  it("takes an address out of Chinese, Japanese and Korean text", () => {
    const asked = (text: string) =>
      seenWebAddresses([{ id: "u", role: "user", parts: [{ type: "text", text }] }])
    const article = key("https://example.com/article")
    for (const text of [
      "帮我读一下https://example.com/article，谢谢",
      "https://example.com/article。",
      "（https://example.com/article）讲了什么",
      "“https://example.com/article”说了什么",
      "https://example.com/article、https://example.com/other",
      "https://example.com/articleを要約して",
      "https://example.com/article입니다",
    ]) {
      expect({ text, seen: asked(text).has(article) }).toEqual({ text, seen: true })
    }
    expect(asked("https://example.com，谢谢").has(key("https://example.com"))).toBe(true)
    expect(
      asked("https://example.com/article、https://example.com/other").has(
        key("https://example.com/other"),
      ),
    ).toBe(true)
    // An address with letters of its own stays whole.
    expect(
      asked("读 https://ja.wikipedia.org/wiki/ゴライアスガエル 吧").has(
        key("https://ja.wikipedia.org/wiki/ゴライアスガエル"),
      ),
    ).toBe(true)
  })
})

describe("seenWebAddresses, for an address written out", () => {
  // Copied from a chat app or a document that shows an address decoded.
  it("has an address with Chinese, Japanese or Korean punctuation in it", () => {
    for (const address of [
      "https://zh.wikipedia.org/wiki/复仇者联盟4：终局之战",
      "https://ja.wikipedia.org/wiki/【推しの子】",
      "https://zh.wikipedia.org/wiki/《红楼梦》",
      "https://zh.wikipedia.org/wiki/“一带一路”倡议",
      "https://zh.wikipedia.org/wiki/中华人民共和国（1949年至今）",
      "https://example.com/search?q=东京，大阪",
    ]) {
      for (const text of [address, `请读 ${address} 谢谢`]) {
        expect({ text, seen: seenIn(text).has(key(address)) }).toEqual({ text, seen: true })
      }
    }
  })
})

describe("isLocalNetworkAddress", () => {
  const local = (address: string) => isLocalNetworkAddress(new URL(address))

  it("knows the user's own computer and network", () => {
    for (const address of [
      "http://localhost:3000/",
      "http://app.localhost/",
      "http://127.0.0.1/",
      "http://2130706433/",
      "http://0x7f.0.0.1/",
      "http://10.0.0.8/",
      "http://172.16.4.1/",
      "http://172.31.255.255/",
      "http://192.168.1.1/admin",
      "http://169.254.169.254/latest/meta-data/",
      "http://100.64.0.1/",
      "http://0.0.0.0/",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[fd12:3456::1]/",
      "http://[fe80::1]/",
      "http://router/",
      "http://printer.local/",
      "http://nas.home.arpa/",
      "http://db.internal/",
      "http://localhost.localdomain/",
      "http://app.test/",
      "http://host.invalid/",
      "http://www.example/",
      "http://jira.corp/",
      "http://nas.home/",
      "http://webmail.mail/",
      "http://wiki.intranet/",
      "http://x.private/",
    ]) {
      expect({ address, local: local(address) }).toEqual({ address, local: true })
    }
  })

  it("lets public addresses through", () => {
    for (const address of [
      "https://example.com/",
      "https://8.8.8.8/",
      "https://172.32.0.1/",
      "https://192.169.0.1/",
      "https://[2001:db8::1]/",
      "https://[::ffff:8.8.8.8]/",
      "https://localhost.example.com/",
      "https://corp.example.com/",
      "https://test.com/",
      "https://contest.org/",
      "https://example.homes/",
      "https://news.email/",
    ]) {
      expect({ address, local: local(address) }).toEqual({ address, local: false })
    }
  })
})
