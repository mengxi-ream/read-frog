// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"

interface Entry {
  key: string
  url: string
  state: unknown
  /** Where the page was scrolled as it left this entry. */
  top: number
}

/**
 * The window's history with the names Firefox gives its entries, which jsdom's has none of. As in
 * Firefox, `traverseTo()` comes later, a push is heard of at once, and the page is scrolled to where
 * an entry was left after its `popstate`.
 */
class FakeHistory {
  entries: Entry[] = [{ key: "e0", url: "/", state: null, top: 0 }]
  index = 0
  scrollTop = 0
  private made = 0
  readonly navigation = Object.assign(new EventTarget(), {
    entries: () => this.entries,
    traverseTo: (key: string) => {
      setTimeout(() => this.goBack(this.index - this.entries.findIndex((one) => one.key === key)))
    },
  })

  constructor() {
    Object.defineProperty(this.navigation, "currentEntry", {
      get: () => ({ ...this.current, index: this.index }),
    })
  }

  get current() {
    return this.entries[this.index]!
  }

  get state() {
    return this.current.state
  }

  fire(type: string, detail: object) {
    this.navigation.dispatchEvent(Object.assign(new Event(type), detail))
  }

  pushState(state: unknown, _title: string, url = this.current.url) {
    this.made += 1
    const from = this.current
    from.top = this.scrollTop
    const entry: Entry = { key: `e${this.made}`, url, state, top: 0 }
    this.fire("navigate", { navigationType: "push", destination: entry })
    this.entries = [...this.entries.slice(0, this.index + 1), entry]
    this.index += 1
    this.fire("currententrychange", { navigationType: "push", from })
  }

  replaceState(state: unknown, _title: string, url = this.current.url) {
    this.fire("navigate", { navigationType: "replace", destination: this.current })
    this.entries[this.index] = { ...this.current, url, state }
    this.fire("currententrychange", { navigationType: "replace", from: this.current })
  }

  /** The user's Back, or a script's once it comes. */
  goBack(steps = 1) {
    const from = this.current
    this.fire("navigate", {
      navigationType: "traverse",
      destination: this.entries[this.index - steps],
    })
    this.index -= steps
    this.fire("currententrychange", { navigationType: "traverse", from })
    window.dispatchEvent(new PopStateEvent("popstate", { state: this.state }))
    this.scrollTop = this.current.top
  }
}

let fake: FakeHistory
let heard: string[]

/** The page's own listeners, there before ours. */
function hearAsPage() {
  const onPop = () => heard.push("popstate")
  const onNavigate = (event: Event) =>
    heard.push(`navigate ${(event as unknown as { navigationType: string }).navigationType}`)
  const onEntryChange = () => heard.push("currententrychange")
  window.addEventListener("popstate", onPop)
  fake.navigation.addEventListener("navigate", onNavigate)
  fake.navigation.addEventListener("currententrychange", onEntryChange)
}

const settle = async () => await new Promise((resolve) => setTimeout(resolve, 5))

/** A page's own copy of the module, which keeps the page's one Back button. */
async function load() {
  vi.resetModules()
  return await import("../back-button")
}

beforeEach(() => {
  // Each test loads its own copy of the module, and the last one's must not hear this one's events.
  const listening = new AbortController()
  const addEventListener = window.addEventListener.bind(window)
  vi.spyOn(window, "addEventListener").mockImplementation(
    (type: string, listener: EventListenerOrEventListenerObject, options?: unknown) =>
      addEventListener(type, listener, { capture: options === true, signal: listening.signal }),
  )
  onTestFinished(() => listening.abort())
  vi.stubEnv("BROWSER", "firefox")
  fake = new FakeHistory()
  vi.stubGlobal("history", fake)
  vi.stubGlobal("location", {
    get href() {
      return fake.current.url
    },
  })
  vi.stubGlobal("navigation", fake.navigation)
  vi.spyOn(window, "scrollX", "get").mockReturnValue(0)
  vi.spyOn(window, "scrollY", "get").mockImplementation(() => fake.scrollTop)
  vi.spyOn(window, "scrollTo").mockImplementation(((to: ScrollToOptions) => {
    fake.scrollTop = to.top!
  }) as typeof window.scrollTo)
  heard = []
  hearAsPage()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("Back in a browser with a CloseWatcher that hears it", () => {
  class FakeCloseWatcher {
    static last: FakeCloseWatcher
    onclose: (() => void) | null = null
    destroyed = false
    constructor() {
      FakeCloseWatcher.last = this
    }
    destroy() {
      this.destroyed = true
    }
  }

  it("goes to it, and leaves the page's history alone", async () => {
    vi.stubEnv("BROWSER", "edge")
    vi.stubGlobal("CloseWatcher", FakeCloseWatcher)
    const { noteTouch, takeBack } = await load()
    const onBack = vi.fn<() => void>()
    noteTouch()

    const release = takeBack(onBack)
    FakeCloseWatcher.last.onclose?.()
    expect(onBack).toHaveBeenCalledOnce()
    release()
    expect(FakeCloseWatcher.last.destroyed).toBe(true)
    expect(fake.entries).toHaveLength(1)
  })

  // Firefox 162 on Android has one, and never gives it the button.
  it("isn't asked for one in Firefox", async () => {
    vi.stubGlobal("CloseWatcher", FakeCloseWatcher)
    const { noteTouch, takeBack, takeBackInFrame } = await load()
    noteTouch()

    expect(takeBackInFrame(() => {})).toBeNull()
    takeBack(() => {})
    expect(fake.entries).toHaveLength(2)
  })
})

describe("Back in a browser without", () => {
  it("takes off an entry of ours, the same as the page's, which hears nothing of it", async () => {
    const { noteTouch, takeBack } = await load()
    fake.current.state = { route: "article" }
    const onBack = vi.fn<() => void>()
    noteTouch()

    takeBack(onBack)
    expect(fake.entries).toHaveLength(2)
    expect(fake.current).toMatchObject({ url: "/", state: { route: "article" } })

    fake.goBack()
    expect(onBack).toHaveBeenCalledOnce()
    expect(fake.index).toBe(0)
    expect(heard).toEqual([])
  })

  it("leaves the page where it is, and not where it was as the panel opened", async () => {
    const { noteTouch, takeBack } = await load()
    fake.scrollTop = 1000
    noteTouch()
    takeBack(() => {})
    fake.scrollTop = 1600

    fake.goBack()
    expect(fake.scrollTop).toBe(1000)
    await new Promise(requestAnimationFrame)
    expect(fake.scrollTop).toBe(1600)
  })

  it("takes the entry off again when it is given up unused, for the next Back to leave the page", async () => {
    const { noteTouch, takeBack } = await load()
    const onBack = vi.fn<() => void>()
    noteTouch()

    takeBack(onBack)()
    await settle()

    expect(fake.index).toBe(0)
    expect(onBack).not.toHaveBeenCalled()
    expect(heard).toEqual([])
  })

  it("still has Back when it is taken again before that entry is off", async () => {
    const { noteTouch, takeBack } = await load()
    const second = vi.fn<() => void>()
    noteTouch()
    takeBack(() => {})()

    takeBack(second)
    await settle()
    expect(fake.index).toBe(1)

    fake.goBack()
    expect(second).toHaveBeenCalledOnce()
    expect(fake.index).toBe(0)
    expect(heard).toEqual([])
  })

  it("waits for a touch on a page nobody touched: Firefox's Back would pass over it and leave", async () => {
    const { noteTouch, takeBack } = await load()
    const onBack = vi.fn<() => void>()

    const release = takeBack(onBack)
    expect(fake.entries).toHaveLength(1)
    noteTouch()
    noteTouch()
    expect(fake.entries).toHaveLength(2)

    release()
    await settle()
    takeBack(onBack)
    expect(fake.index).toBe(1)
  })

  it("has nothing to take off when nobody touched the page", async () => {
    const { takeBack } = await load()

    takeBack(() => {})()
    await settle()

    expect(heard).toEqual([])
    expect(fake.index).toBe(0)
  })

  it("lets the page's own moves through, and is first again after the next touch", async () => {
    const { noteTouch, takeBack } = await load()
    const onBack = vi.fn<() => void>()
    noteTouch()
    takeBack(onBack)

    fake.pushState({ video: 2 }, "", "/video-2")
    expect(heard).toEqual(["navigate push", "currententrychange"])
    noteTouch()
    expect(fake.current).toMatchObject({ url: "/video-2", state: { video: 2 } })
    expect(fake.entries).toHaveLength(4)

    fake.goBack()
    expect(onBack).toHaveBeenCalledOnce()
    expect(fake.current).toMatchObject({ url: "/video-2", state: { video: 2 } })
    expect(heard).toHaveLength(2)

    fake.goBack()
    expect(heard).toContain("popstate")
  })

  it("leaves the page what it made of our entry, which it took for its own", async () => {
    const { noteTouch, takeBack } = await load()
    noteTouch()

    const release = takeBack(() => {})
    fake.replaceState({ page: 2 }, "", "/?page=2")
    release()
    await settle()
    expect(fake.index).toBe(0)
    expect(fake.current).toMatchObject({ url: "/?page=2", state: { page: 2 } })

    takeBack(() => {})
    fake.replaceState({ page: 3 }, "", "/?page=3")
    fake.goBack()
    expect(fake.index).toBe(0)
    expect(fake.current).toMatchObject({ url: "/?page=3", state: { page: 3 } })
    // Only its own.
    expect(heard).toEqual([
      ...["navigate replace", "currententrychange"],
      ...["navigate replace", "currententrychange"],
    ])
  })

  it("goes nowhere when it is given up after the page went back past our entry", async () => {
    fake.pushState(null, "", "/b")
    const { noteTouch, takeBack } = await load()
    noteTouch()

    const release = takeBack(() => {})
    fake.goBack(2)
    release()
    await settle()

    expect(fake.index).toBe(0)
  })

  it("finds its entry there when the page was reloaded with it", async () => {
    fake.pushState(null, "")
    heard = []
    const { takeBack } = await load()
    const onBack = vi.fn<() => void>()

    takeBack(onBack, { reopened: true })
    expect(fake.entries).toHaveLength(2)
    fake.goBack()

    expect(onBack).toHaveBeenCalledOnce()
    expect(heard).toEqual([])

    // Back closed something in the panel, which stays: the next Back is ours too, untouched.
    takeBack(onBack)
    expect(fake.index).toBe(1)
  })

  it("still has Back once the page has only kept something on the entry", async () => {
    const { noteTouch, takeBack } = await load()
    const onBack = vi.fn<() => void>()
    noteTouch()
    takeBack(onBack)

    fake.fire("currententrychange", { navigationType: null, from: fake.current })
    fake.goBack()
    expect(onBack).toHaveBeenCalledOnce()
  })

  it("has Back again when the page went on and came back to our entry", async () => {
    const { noteTouch, takeBack } = await load()
    const onBack = vi.fn<() => void>()
    noteTouch()
    takeBack(onBack)

    fake.pushState({ video: 2 }, "", "/video-2")
    fake.goBack()
    expect(heard).toContain("popstate")
    expect(onBack).not.toHaveBeenCalled()

    heard = []
    fake.goBack()
    expect(onBack).toHaveBeenCalledOnce()
    expect(heard).toEqual([])
  })

  // Firefox's Back passes over our entry when nobody touched the panel, and the page's own comes
  // back from the cache as it was, the panel with it.
  it("goes nowhere when it is given up on the page's entry under ours", async () => {
    fake.pushState(null, "", "/a")
    const { noteTouch, takeBack } = await load()
    noteTouch()
    const release = takeBack(() => {})
    fake.index -= 1

    release()
    await settle()
    expect(fake.current.url).toBe("/a")
  })

  it("lets the page hear of its own Back after a push that crossed the closing", async () => {
    const { noteTouch, takeBack } = await load()
    const onBack = vi.fn<() => void>()
    noteTouch()

    takeBack(onBack)()
    fake.pushState({ video: 2 }, "", "/video-2")
    await settle()
    expect(fake.current.url).toBe("/")
    expect(heard).toContain("popstate")

    takeBack(onBack)
    fake.goBack()
    expect(onBack).toHaveBeenCalledOnce()
  })

  // Firefox before 147.
  it("leaves Back alone where nothing says which entry the page is on", async () => {
    vi.stubGlobal("navigation", undefined)
    const { noteTouch, takeBack } = await load()
    const onBack = vi.fn<() => void>()
    noteTouch()

    const release = takeBack(onBack)
    noteTouch()
    expect(fake.entries).toHaveLength(1)
    release()
    await settle()
    expect(fake.index).toBe(0)
  })
})
