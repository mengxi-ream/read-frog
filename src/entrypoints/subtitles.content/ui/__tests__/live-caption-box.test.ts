// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest"
import { createRowAnimator } from "../live-caption-box"

// The animator turns the pure row diff into DOM: appends new units, keeps a
// rewritten prefix and fades only the tail, and swaps sentence blocks while
// keeping at most the previous and current one. Layout (settle/translateY) is a
// no-op in jsdom and is verified visually instead; here we pin the DOM structure.
function setup(sep: " " | "") {
  const host = document.createElement("div")
  const row = document.createElement("div")
  row.appendChild(host)
  document.body.appendChild(row)
  // Not reduced, so the fade class is applied; layout (settle) is a no-op in jsdom.
  return { host, animator: createRowAnimator(host, row, sep, () => false) }
}

const text = (host: HTMLElement) => host.textContent

describe("createRowAnimator", () => {
  beforeEach(() => {
    document.body.innerHTML = ""
  })

  it("opens one block for a new sentence and appends only the new words", () => {
    const { host, animator } = setup(" ")
    animator.sync({ key: "f0", text: "hello there" })
    expect(host.querySelectorAll(".rf-lc-blk")).toHaveLength(1)
    const spansAfterFirst = host.querySelectorAll(".rf-lc-w").length

    animator.sync({ key: "f0", text: "hello there friend" })
    // Still one block; the earlier words keep their nodes, only "friend" is added.
    expect(host.querySelectorAll(".rf-lc-blk")).toHaveLength(1)
    expect(host.querySelectorAll(".rf-lc-w").length).toBe(spansAfterFirst + 1)
    expect(text(host)).toBe("hello there friend")
  })

  it("keeps the shared prefix and fades only the rewritten tail", () => {
    const { host, animator } = setup("")
    animator.sync({ key: "f0", text: "你好世界" })
    animator.sync({ key: "f0", text: "你好朋友们" })
    expect(text(host)).toBe("你好朋友们")
    // "你好" is kept as a static span; "朋友们" fade in grapheme by grapheme.
    const spans = [...host.querySelectorAll<HTMLElement>(".rf-lc-w")]
    const faded = spans.filter((s) => s.classList.contains("rf-lc-in"))
    expect(faded.map((s) => s.textContent)).toEqual(["朋", "友", "们"])
  })

  it("rewrites in place for the same sentence key without opening a new block", () => {
    const { host, animator } = setup(" ")
    animator.sync({ key: "s0", text: "hello world" })
    expect(host.querySelectorAll(".rf-lc-blk")).toHaveLength(1)
    // The same sentence commits, recased and with a word added: a rewrite, not a new block.
    animator.sync({ key: "s0", text: "Hello world today" })
    expect(host.querySelectorAll(".rf-lc-blk")).toHaveLength(1)
    expect(text(host)).toBe("Hello world today")
  })

  it("keeps at most the previous and current sentence block on a sentence change", () => {
    const { host, animator } = setup(" ")
    animator.sync({ key: "c0", text: "first sentence" })
    animator.sync({ key: "f1", text: "second sentence" })
    expect(host.querySelectorAll(".rf-lc-blk")).toHaveLength(2)
    // A third sentence drops the oldest block.
    animator.sync({ key: "f2", text: "third one" })
    expect(host.querySelectorAll(".rf-lc-blk")).toHaveLength(2)
    expect(text(host)).toContain("third one")
    expect(text(host)).not.toContain("first")
  })

  it("clears the row when there is nothing to show", () => {
    const { host, animator } = setup("")
    animator.sync({ key: "f0", text: "你好" })
    animator.sync(null)
    expect(host.children).toHaveLength(0)
  })
})
