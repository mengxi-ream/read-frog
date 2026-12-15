import type { ChatUIMessage } from "../types"
import { describe, expect, it } from "vitest"
import {
  findWebAddresses,
  isLocalNetworkAddress,
  parseWebAddress,
  seenWebAddresses,
  webAddressKey,
} from "../web-urls"

const key = (address: string) => webAddressKey(parseWebAddress(address)!)

describe("findWebAddresses", () => {
  it("finds addresses in prose, without the punctuation that follows them", () => {
    expect(
      findWebAddresses(
        "See https://example.com/a, then https://example.com/b. Or (https://example.com/c)!",
      ),
    ).toEqual(["https://example.com/a", "https://example.com/b", "https://example.com/c"])
  })

  it("reads a Markdown link's address and keeps a bracket the address opened itself", () => {
    expect(
      findWebAddresses(
        "[Frog](https://en.wikipedia.org/wiki/Frog_(disambiguation)) and [Toad](https://example.com/toad)",
      ),
    ).toEqual(["https://en.wikipedia.org/wiki/Frog_(disambiguation)", "https://example.com/toad"])
  })

  it("stops at a quote or an angle bracket", () => {
    expect(findWebAddresses(`<a href="https://example.com/x?a=1&b=2">x</a>`)).toEqual([
      "https://example.com/x?a=1&b=2",
    ])
  })

  it("finds no address in text without one", () => {
    expect(findWebAddresses("ftp://example.com and example.com")).toEqual([])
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
          toolName: "web_search",
          toolCallId: "c2",
          state: "output-available",
          input: { queries: ["frogs"] },
          output: {
            text: "1. Frogs",
            sources: [{ title: "Frogs", url: "https://found.example.com/frogs" }],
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

  it("has the user's addresses and every tool result's, but none the model wrote", () => {
    const seen = seenWebAddresses(messages)
    expect([...seen].sort()).toEqual(
      [
        key("https://example.com/article"),
        key("https://news.example.org/today"),
        key("https://selected.example.net/x"),
        key("https://example.com/article/2"),
        key("https://found.example.com/frogs"),
      ].sort(),
    )
    expect(seen.has(key("https://made-up.example.com/?notes=secret"))).toBe(false)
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
    ]) {
      expect({ address, local: local(address) }).toEqual({ address, local: false })
    }
  })
})
