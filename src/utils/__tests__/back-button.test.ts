// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"

interface Entry {
  key: string
  url: string
  state: unknown
  scrollRestoration: ScrollRestoration
}

/**
 * The window's history with the names Firefox gives its entries, which jsdom's has none of. As in
 * a browser, `back()` comes later, and a push is heard of at once.
 */
class FakeHistory {
  entries: Entry[] = [{ key: "e0", url: "/", state: null, scrollRestoration: "auto" }]
  index = 0
  private made = 0
  readonly navigation = Object.assign(new EventTarget(), { entries: () => this.entries })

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

  get length() {
    return this.entries.length
  }

  get scrollRestoration() {
    return this.current.scrollRestoration
  }

  set scrollRestoration(value: ScrollRestoration) {
    this.current.scrollRestoration = value
  }

  private fire(type: string, detail: object) {
    this.navigation.dispatchEvent(Object.assign(new Event(type), detail))
  }

  pushState(state: unknown, _title: string, url = this.current.url) {
    this.made += 1
    const { scrollRestoration } = this.current
    const entry: Entry = { key: `e${this.made}`, url, state, scrollRestoration }
    this.fire("navigate", { navigationType: "push", destination: entry })
    this.entries = [...this.entries.slice(0, this.index + 1), entry]
    this.index += 1
    this.fire("currententrychange", { navigationType: "push" })
  }

  replaceState(state: unknown, _title: string, url = this.current.url) {
    this.fire("navigate", { navigationType: "replace", destination: this.current })
    this.entries[this.index] = { ...this.current, url, state }
    this.fire("currententrychange", { navigationType: "replace" })
  }

  /** The user's Back, or a script's once it comes. */
  goBack(steps = 1) {
    this.fire("navigate", {
      navigationType: "traverse",
      destination: this.entries[this.index - steps],
    })
    this.index -= steps
    this.fire("currententrychange", { navigationType: "traverse" })
    window.dispatchEvent(new PopStateEvent("popstate", { state: this.state }))
  }

  back() {
    setTimeout(() => this.goBack())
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
    // Back must not put the page where it was scrolled as the panel opened.
    expect(fake.entries[0]!.scrollRestoration).toBe("manual")

    fake.goBack()
    expect(onBack).toHaveBeenCalledOnce()
    expect(fake.index).toBe(0)
    expect(fake.current.scrollRestoration).toBe("auto")
    expect(heard).toEqual([])
  })

  it("takes the entry off again when it is given up unused, for the next Back to leave the page", async () => {
    const { noteTouch, takeBack } = await load()
    const onBack = vi.fn<() => void>()
    noteTouch()

    takeBack(onBack)()
    await settle()

    expect(fake.index).toBe(0)
    expect(fake.current.scrollRestoration).toBe("auto")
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

  // Firefox before 147.
  it("leaves a page alone that went on, where no event tells of it", async () => {
    vi.stubGlobal("navigation", undefined)
    const { noteTouch, takeBack } = await load()
    const onBack = vi.fn<() => void>()
    noteTouch()

    const release = takeBack(onBack)
    fake.pushState({ video: 2 }, "", "/video-2")
    release()
    await settle()
    expect(fake.current.url).toBe("/video-2")

    takeBack(onBack)
    fake.pushState({ video: 3 }, "", "/video-3")
    noteTouch()
    fake.goBack()
    expect(onBack).toHaveBeenCalledOnce()
    expect(fake.current.url).toBe("/video-3")
  })
})
