// @vitest-environment jsdom
import type { DifficultWordsView } from "../session"
import { act, render, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { difficultWordsTab } from "@/utils/difficult-words/tab-state"
import { layoutQueries, vocabProfilesQuery } from "@/utils/layout-calls/queries"
import { DifficultWords } from "../index"

const mocks = vi.hoisted(() => ({
  signedIn: true,
  /** The keys registered and not unregistered since. */
  keys: new Set<string>(),
  view: {
    card: null,
    check: null,
    levelLang: null,
    spotCheck: null,
    spotCheckWaiting: false,
  } as DifficultWordsView,
  receiveFrameEvent: vi.fn<(...args: unknown[]) => void>(),
  noteLevelDismissed: vi.fn<(method: string) => void>(),
  /** The server refuses the account, as the session says. */
  refuse: () => {},
  /** Whether the tab was marking before the page loaded. */
  tabMarking: false,
  sendMessage: vi.fn<(type: string, data?: unknown) => Promise<unknown>>(),
  handlers: new Map<string, (message: { data: any }) => unknown>(),
  trackFeatureUsed: vi.fn<(context: unknown) => Promise<void>>(() => Promise.resolve()),
  showSignInRequiredNotice: vi.fn<() => void>(),
}))

vi.mock("@tanstack/hotkeys", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/hotkeys")>()),
  HotkeyManager: {
    getInstance: () => ({
      register: (chord: string) => {
        mocks.keys.add(chord)
        return { unregister: () => mocks.keys.delete(chord) }
      },
    }),
  },
}))
vi.mock("@/utils/atoms/config", async () => {
  const jotai = await import("jotai")
  const config = jotai.atom({
    difficultWords: { enabled: true },
    pageTranslation: { mode: "bilingual" },
    language: { targetCode: "zh-Hans" },
  })
  return {
    configAtom: config,
    configFieldsAtomMap: { difficultWords: jotai.atom((get) => get(config).difficultWords) },
  }
})
vi.mock("@/utils/difficult-words/tab-state", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/difficult-words/tab-state")>()),
  useDifficultWordsSignedIn: () => ({ data: mocks.signedIn }),
}))
vi.mock("@/utils/message", () => ({
  onMessage: (type: string, handler: (message: { data: any }) => unknown) => {
    mocks.handlers.set(type, handler)
    return () => mocks.handlers.delete(type)
  },
  sendMessage: mocks.sendMessage,
}))
vi.mock("@/utils/annotate/marks", () => ({ supportsHighlightApi: () => true }))
vi.mock("@/utils/analytics", () => ({
  createFeatureUsageContext: () => ({}),
  trackFeatureUsed: mocks.trackFeatureUsed,
}))
vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: vi.fn<(toast: unknown) => string>() },
}))
vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))
vi.mock("../../annotation/provider", () => ({
  useAnnotation: () => ({ mode: false, annotate: () => false }),
}))
vi.mock("../card", () => ({ DifficultWordCard: () => null }))
vi.mock("../known-check", () => ({ KnownCheck: () => null }))
vi.mock("../level-picker", () => ({ LevelPicker: () => null }))
vi.mock("../spot-check", () => ({
  SpotCheckStart: () => null,
  SpotCheck: () => null,
}))
vi.mock("../session", () => ({
  DifficultWordsSession: class {
    start = vi.fn<() => void>()
    dispose = vi.fn<() => void>()
    subscribe = () => () => {}
    getView = () => mocks.view
    receiveFrameEvent = mocks.receiveFrameEvent
    noteLevelDismissed = mocks.noteLevelDismissed

    constructor(options: { onRestricted: () => void }) {
      mocks.refuse = options.onRestricted
    }
  },
  showSignInRequiredNotice: mocks.showSignInRequiredNotice,
}))

beforeEach(() => {
  mocks.sendMessage.mockImplementation(async (type) => {
    if (type === "getDifficultWordsSignedIn") return mocks.signedIn
    if (type === "getDifficultWordsTabMarking") return mocks.tabMarking
    return false
  })
})

/** What the page told the background to remember for the tab, in order. */
function remembered() {
  return mocks.sendMessage.mock.calls
    .filter(([type]) => type === "setDifficultWordsTabMarking")
    .map(([, data]) => (data as { enabled: boolean }).enabled)
}

function marking(store: ReturnType<typeof createStore>) {
  return (
    <Provider store={store}>
      <DifficultWords />
    </Provider>
  )
}

afterEach(() => {
  mocks.signedIn = true
  mocks.tabMarking = false
  mocks.keys.clear()
  difficultWordsTab.setEnabled(false, null)
  vi.clearAllMocks()
})

describe("DifficultWords", () => {
  it("keeps its key while marking is on, after the reader signed out", async () => {
    const store = createStore()
    const { rerender, unmount } = render(marking(store))
    expect(mocks.keys).toEqual(new Set(["Alt+Shift+V"]))

    await act(async () => {
      difficultWordsTab.setEnabled(true, null)
    })
    await waitFor(() => {
      expect(difficultWordsTab.getState().enabled).toBe(true)
    })

    mocks.signedIn = false
    rerender(marking(store))
    // On, it can always be switched off.
    expect(mocks.keys).toEqual(new Set(["Alt+Shift+V"]))

    await act(async () => {
      difficultWordsTab.setEnabled(false, null)
    })
    expect(difficultWordsTab.getState().enabled).toBe(false)
    expect(mocks.keys).toEqual(new Set())
    unmount()
  })

  // A layout's cards show the reader's level (the vocab.profile function),
  // whether the page is marking or not.
  it("has the page's cards read the levels again once one is set, or a language is no longer learned", async () => {
    const load = vi.fn<() => Promise<string>>(async () => "levels")
    const read = () =>
      layoutQueries.client.query({ ...vocabProfilesQuery("reader"), queryFn: load })
    const told = (data: unknown) => mocks.handlers.get("difficultWordsThresholdChanged")!({ data })
    const { unmount } = render(marking(createStore()))
    await read()

    // A threshold an answer moved: the levels are as they were.
    told({ kind: "versions", versions: [{ lang: "en", v: 2 }] })
    await read()
    expect(load).toHaveBeenCalledTimes(1)

    told({ kind: "level", lang: "en", v: 3 })
    await read()
    expect(load).toHaveBeenCalledTimes(2)

    told({ kind: "notLearning", lang: "en", skipped: true })
    await read()
    told({ kind: "notLearning", lang: "en", skipped: false })
    await read()
    expect(load).toHaveBeenCalledTimes(4)
    unmount()
  })

  describe("what closes a level picker that is up", () => {
    async function start() {
      const store = createStore()
      const { unmount } = render(marking(store))
      await act(async () => {
        difficultWordsTab.setEnabled(true, "popup")
      })
      await waitFor(() => expect(difficultWordsTab.getState().enabled).toBe(true))
      return { store, unmount }
    }

    it.each([
      [
        "the popup",
        () => mocks.handlers.get("setDifficultWordsEnabled")!({ data: { enabled: false } }),
      ],
      ["the floating button", () => difficultWordsTab.setEnabled(false, "floating_button")],
      [
        "the key",
        () =>
          mocks.handlers.get("difficultWordsFrameEvent")!({
            data: { frameId: 12, instance: "a", event: { kind: "toggle" } },
          }),
      ],
      [
        "the setting",
        (store: ReturnType<typeof createStore>) =>
          store.set(
            configAtom as never,
            {
              ...store.get(configAtom),
              difficultWords: { enabled: false },
            } as never,
          ),
      ],
    ])("is the reader switching marking off from %s", async (_from, switchOff) => {
      const { store, unmount } = await start()

      await act(async () => {
        await switchOff(store)
      })

      expect(difficultWordsTab.getState().enabled).toBe(false)
      expect(mocks.noteLevelDismissed.mock.calls).toEqual([["scan_off"]])
      unmount()
    })

    it("is not the reader when the server refuses the account, or the page goes", async () => {
      const refused = await start()
      await act(async () => {
        mocks.refuse()
      })
      expect(difficultWordsTab.getState().enabled).toBe(false)
      refused.unmount()

      const gone = await start()
      gone.unmount()
      expect(difficultWordsTab.getState().enabled).toBe(false)

      expect(mocks.noteLevelDismissed).not.toHaveBeenCalled()
    })
  })

  describe("in a tab that marks the pages it loads", () => {
    it("starts by itself as a page loads in a tab that was marking, as nobody's new use", async () => {
      mocks.tabMarking = true
      const { unmount } = render(marking(createStore()))

      await waitFor(() => expect(difficultWordsTab.getState().enabled).toBe(true))
      expect(remembered()).toEqual([])
      expect(mocks.trackFeatureUsed).not.toHaveBeenCalled()
      unmount()
    })

    it("remembers it for the tab when the reader switches it on or off, not when the page goes", async () => {
      const store = createStore()
      const first = render(marking(store))
      await act(async () => {
        difficultWordsTab.setEnabled(true, "popup")
      })
      await waitFor(() => expect(difficultWordsTab.getState().enabled).toBe(true))
      expect(remembered()).toEqual([true])
      expect(mocks.trackFeatureUsed).toHaveBeenCalledTimes(1)

      // The page goes, or its UI mounts again (another UI language): still on for the tab.
      first.unmount()
      expect(remembered()).toEqual([true])

      const second = render(marking(store))
      await act(async () => {
        difficultWordsTab.setEnabled(false, "popup")
      })
      expect(remembered()).toEqual([true, false])
      second.unmount()
    })

    it("asks the tab only once a page Chrome prerendered in it is shown", async () => {
      mocks.tabMarking = true
      Object.defineProperty(document, "prerendering", { value: true, configurable: true })
      try {
        const { unmount } = render(marking(createStore()))
        await new Promise((resolve) => setTimeout(resolve, 0))
        // The tab does not count the page as its own yet, and would say no.
        expect(mocks.sendMessage).not.toHaveBeenCalledWith("getDifficultWordsTabMarking", undefined)

        Object.defineProperty(document, "prerendering", { value: false, configurable: true })
        document.dispatchEvent(new Event("prerenderingchange"))

        await waitFor(() => expect(difficultWordsTab.getState().enabled).toBe(true))
        unmount()
      } finally {
        Reflect.deleteProperty(document, "prerendering")
      }
    })

    it("remembers it for the tab again as the page comes back marking from the back/forward cache", async () => {
      const { unmount } = render(marking(createStore()))
      // Not marking: nothing to remember.
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))
      expect(remembered()).toEqual([])

      await act(async () => {
        difficultWordsTab.setEnabled(true, "popup")
      })
      await waitFor(() => expect(remembered()).toEqual([true]))
      // A page loaded afresh was remembered as it started.
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }))
      expect(remembered()).toEqual([true])
      // Back from the cache: the tab forgot it as it left the site.
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))
      expect(remembered()).toEqual([true, true])
      unmount()
    })

    it("stops marking the tab when a page it loads can't mark, saying why once", async () => {
      mocks.tabMarking = true
      mocks.signedIn = false
      const { unmount } = render(marking(createStore()))

      await waitFor(() => expect(remembered()).toEqual([false]))
      expect(mocks.showSignInRequiredNotice).toHaveBeenCalledTimes(1)
      expect(difficultWordsTab.getState().enabled).toBe(false)
      unmount()
    })

    it("hands a book section's words to the session, and switches with the key pressed in one", async () => {
      const { unmount } = render(marking(createStore()))
      const frameEvent = (event: unknown) =>
        mocks.handlers.get("difficultWordsFrameEvent")!({
          data: { frameId: 12, instance: "a", event },
        })

      await act(async () => {
        frameEvent({ kind: "toggle" })
      })
      await waitFor(() => expect(difficultWordsTab.getState().enabled).toBe(true))
      expect(mocks.trackFeatureUsed).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: "success" }),
      )

      frameEvent({ kind: "hello" })
      expect(mocks.receiveFrameEvent).toHaveBeenCalledWith(12, "a", { kind: "hello" })

      await act(async () => {
        frameEvent({ kind: "toggle" })
      })
      expect(difficultWordsTab.getState().enabled).toBe(false)
      unmount()
    })
  })
})
