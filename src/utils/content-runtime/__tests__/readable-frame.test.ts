// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { whenFrameIsReadable } from "../readable-frame"

const ARTICLE = "<p>An article worth translating.</p>"

function createFrame(body: string, [width, height]: [number, number] = [300, 250]) {
  const iframe = document.createElement("iframe")
  document.body.append(iframe)
  const frame = iframe.contentWindow!
  frame.document.body.innerHTML = body
  resize(frame, [width, height])
  return frame
}

function resize(frame: Window, [innerWidth, innerHeight]: [number, number]) {
  Object.assign(frame, { innerWidth, innerHeight })
  frame.dispatchEvent(new Event("resize"))
}

/** Whether the frame counts as readable, now that `change` has happened and been noticed. */
function watch(frame: Window) {
  let readable = false
  void whenFrameIsReadable(frame).then(() => (readable = true))
  return async (change?: () => void) => {
    change?.()
    await vi.advanceTimersByTimeAsync(1_000)
    return readable
  }
}

describe("whenFrameIsReadable", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
  })

  it("does not wait for a frame that shows text already", async () => {
    await expect(whenFrameIsReadable(createFrame(ARTICLE))).resolves.toBeUndefined()
  })

  it("waits for text that is added later", async () => {
    const frame = createFrame("<div></div>")
    const isReadableAfter = watch(frame)

    expect(await isReadableAfter()).toBe(false)
    expect(
      await isReadableAfter(() => (frame.document.querySelector("div")!.innerHTML = ARTICLE)),
    ).toBe(true)
  })

  it("waits for text that is written into an empty node", async () => {
    const frame = createFrame("<p> </p>")
    const isReadableAfter = watch(frame)

    expect(await isReadableAfter()).toBe(false)
    expect(
      await isReadableAfter(() => {
        ;(frame.document.querySelector("p")!.firstChild as Text).data = "Late text"
      }),
    ).toBe(true)
  })

  it.each<[string, [number, number]]>([
    ["hidden", [0, 0]],
    ["one pixel in size", [1, 1]],
    ["without a height", [300, 0]],
  ])("waits for a frame that is %s to get a size", async (_, size) => {
    const frame = createFrame(ARTICLE, size)
    const isReadableAfter = watch(frame)

    expect(await isReadableAfter()).toBe(false)
    expect(await isReadableAfter(() => resize(frame, [300, 250]))).toBe(true)
  })

  it("still sees a frame get its size after its document was written anew", async () => {
    const frame = createFrame("", [0, 0])
    const isReadableAfter = watch(frame)

    expect(
      await isReadableAfter(() => {
        frame.document.open()
        frame.document.write(ARTICLE)
        frame.document.close()
      }),
    ).toBe(false)
    expect(await isReadableAfter(() => resize(frame, [300, 250]))).toBe(true)
  })

  it("does not take code, styles or numbers for text", async () => {
    const frame = createFrame(
      "<style>p { color: red }</style><script>void 'text'</script><noscript>text</noscript><p>12:30</p>",
    )
    frame.document.head.innerHTML = "<title>Advertisement</title>"

    expect(await watch(frame)()).toBe(false)
  })

  it("counts a shadow tree as text, since its changes cannot be watched", async () => {
    const frame = createFrame("<div></div>")
    frame.document.querySelector("div")!.attachShadow({ mode: "open" })

    expect(await watch(frame)()).toBe(true)
  })
})
