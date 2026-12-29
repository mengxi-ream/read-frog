// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import type { SiteIntro as SiteIntroEntry } from "@/utils/site-intro/registry"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { atom, createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SETTLE_VISIBLE_MS, TYPING_PAUSE_MS } from "@/hooks/use-user-settled"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  ANNOTATION_LAYER_Z_INDEX,
  SELECTION_CONTENT_OVERLAY_LAYERS,
  UNASKED_CARD_Z_INDEX,
} from "@/utils/constants/selection-overlay-layers"
import { IN_PAGE_PANEL_WIDTH_VAR } from "@/utils/in-page-panel"
import { sendMessage } from "@/utils/message"
import { matchSiteIntro } from "@/utils/site-intro/registry"
import SiteIntro from ".."

vi.mock("#imports", () => ({
  browser: { runtime: { getURL: (path = "") => `chrome-extension://test-extension${path}` } },
}))

vi.mock("@/utils/i18n", () => ({ i18n: { t: (key: string) => key } }))

vi.mock("@/utils/atoms/config", async () => {
  const constants = await import("@/utils/constants/config")
  return { configAtom: atom<Config>(constants.DEFAULT_CONFIG) }
})

vi.mock("@/utils/message", () => ({ sendMessage: vi.fn<(...args: any[]) => any>() }))

vi.mock("@/utils/site-intro/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/site-intro/registry")>()),
  matchSiteIntro: vi.fn<(hostname: string) => SiteIntroEntry | undefined>(),
}))

const PAPER: SiteIntroEntry = {
  id: "paper",
  copy: "paper",
  href: "https://www.readfrog.app/pdf-translation?from=site_intro_paper",
  external: true,
}

let claimGranted = true

function renderIntro(config: Config = DEFAULT_CONFIG) {
  const store = createStore()
  store.set(configAtom, config)
  const view = render(
    <Provider store={store}>
      <SiteIntro />
    </Provider>,
  )
  return { ...view, store }
}

/** Lets time pass, and the claim it may start come back. */
async function wait(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms)
  })
}

const card = () => screen.queryByTestId("site-intro")
const claims = () => vi.mocked(sendMessage).mock.calls.filter(([type]) => type === "claimSiteIntro")

beforeEach(() => {
  vi.useFakeTimers()
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 })
  vi.mocked(matchSiteIntro).mockReturnValue(PAPER)
  claimGranted = true
  vi.mocked(sendMessage).mockImplementation(async (type: string) =>
    type === "claimSiteIntro" ? claimGranted : undefined,
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.mocked(sendMessage).mockReset()
  window.getSelection()?.removeAllRanges()
  document.body.innerHTML = ""
  Reflect.deleteProperty(document, "contentType")
  window.history.replaceState(null, "", "/")
})

describe("SiteIntro", () => {
  it("shows once the page has been read for 10 seconds and scrolled", async () => {
    renderIntro()
    fireEvent.scroll(window)

    await wait(SETTLE_VISIBLE_MS - 500)
    expect(claims()).toHaveLength(0)

    await wait(500)
    expect(claims()).toEqual([["claimSiteIntro", { introId: "paper" }]])
    expect(card()).toBeInTheDocument()
    expect(screen.getByText("siteIntro.paper.title")).toBeInTheDocument()
    // The card waits to be closed: it doesn't go on its own.
    await wait(60_000)
    expect(card()).toBeInTheDocument()
  })

  it("waits for a scroll or a click", async () => {
    renderIntro()
    await wait(SETTLE_VISIBLE_MS * 3)
    expect(claims()).toHaveLength(0)

    fireEvent.pointerDown(document.body)
    await wait(500)
    expect(claims()).toHaveLength(1)
  })

  it("counts only the time the tab is on screen", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    renderIntro()
    fireEvent.scroll(window)
    await wait(SETTLE_VISIBLE_MS * 2)
    expect(claims()).toHaveLength(0)

    visibility.mockReturnValue("visible")
    await wait(SETTLE_VISIBLE_MS)
    expect(claims()).toHaveLength(1)
  })

  it("holds off while someone types", async () => {
    renderIntro()
    fireEvent.scroll(window)
    await wait(SETTLE_VISIBLE_MS - 1000)
    fireEvent.keyDown(document.body, { key: "a" })

    await wait(TYPING_PAUSE_MS - 500)
    expect(claims()).toHaveLength(0)
    await wait(500)
    expect(claims()).toHaveLength(1)
  })

  it("holds off while text is selected", async () => {
    document.body.innerHTML = "<p>Attention is all you need</p>"
    const range = document.createRange()
    range.selectNodeContents(document.querySelector("p")!)
    window.getSelection()!.addRange(range)

    renderIntro()
    fireEvent.scroll(window)
    await wait(SETTLE_VISIBLE_MS * 2)
    expect(claims()).toHaveLength(0)

    window.getSelection()!.removeAllRanges()
    await wait(500)
    expect(claims()).toHaveLength(1)
  })

  it("holds off while the pointer is where the card would show", async () => {
    renderIntro()
    fireEvent.scroll(window)
    fireEvent.pointerMove(window, { clientX: 1100, clientY: 120 })
    await wait(SETTLE_VISIBLE_MS * 2)
    expect(claims()).toHaveLength(0)

    fireEvent.pointerMove(window, { clientX: 400, clientY: 500 })
    await wait(500)
    expect(claims()).toHaveLength(1)
  })

  it("holds off while the pointer is where the card shows left of the side panel in the page", async () => {
    const html = document.documentElement
    // jsdom lays nothing out. The panel starts at 880, and the card ends 16 px before it.
    const clientWidth = vi.spyOn(html, "clientWidth", "get").mockReturnValue(1280)
    html.style.setProperty(IN_PAGE_PANEL_WIDTH_VAR, "400px")
    try {
      renderIntro()
      fireEvent.scroll(window)
      fireEvent.pointerMove(window, { clientX: 700, clientY: 120 })
      await wait(SETTLE_VISIBLE_MS * 2)
      expect(claims()).toHaveLength(0)

      fireEvent.pointerMove(window, { clientX: 200, clientY: 500 })
      await wait(500)
      expect(claims()).toHaveLength(1)
    } finally {
      html.style.removeProperty(IN_PAGE_PANEL_WIDTH_VAR)
      clientWidth.mockRestore()
    }
  })

  // A pointer that hasn't moved since the page loaded sends no pointermove.
  it.each([
    [
      "a wheel or trackpad scroll",
      (x: number, y: number) => fireEvent.wheel(window, { clientX: x, clientY: y }),
    ],
    [
      "a click",
      (x: number, y: number) => fireEvent.pointerDown(document.body, { clientX: x, clientY: y }),
    ],
  ])(
    "learns where a still pointer is from %s, and holds off while it's where the card would show",
    async (_, at) => {
      renderIntro()
      fireEvent.scroll(window)
      at(1100, 120)
      await wait(SETTLE_VISIBLE_MS * 2)
      expect(claims()).toHaveLength(0)

      at(400, 500)
      await wait(500)
      expect(claims()).toHaveLength(1)
    },
  )

  it("asks once per page, and shows nothing when turned down", async () => {
    claimGranted = false
    renderIntro()
    fireEvent.scroll(window)
    await wait(SETTLE_VISIBLE_MS * 3)

    expect(claims()).toHaveLength(1)
    expect(card()).toBeNull()
  })

  it.each([
    ["the cards are turned off", { ...DEFAULT_CONFIG, siteIntros: { enabled: false } }, PAPER],
    ["the site gets no card", DEFAULT_CONFIG, undefined],
    ["they already do what the card is about", DEFAULT_CONFIG, { ...PAPER, isKnown: () => true }],
  ])("asks for nothing when %s", async (_, config, intro) => {
    vi.mocked(matchSiteIntro).mockReturnValue(intro)
    renderIntro(config)
    fireEvent.scroll(window)
    await wait(SETTLE_VISIBLE_MS * 2)

    expect(claims()).toHaveLength(0)
  })

  it("asks for nothing on a PDF in the browser's own viewer, where the PDF button has the corner", async () => {
    // What Chrome and Edge give the top frame of their PDF viewer, on arxiv.org/pdf/... too.
    Object.defineProperty(document, "contentType", { configurable: true, value: "application/pdf" })
    renderIntro()
    fireEvent.scroll(window)
    fireEvent.pointerDown(document.body)
    await wait(SETTLE_VISIBLE_MS * 2)

    expect(claims()).toHaveLength(0)
    expect(card()).toBeNull()
  })

  it("waits out a sign-in page, and counts the time on the page it goes to without loading", async () => {
    window.history.replaceState(null, "", "/login")
    renderIntro()
    fireEvent.scroll(window)
    await wait(SETTLE_VISIBLE_MS * 2)
    expect(claims()).toHaveLength(0)

    // Signed in, a single-page app shows the paper without loading a page. The 20 seconds on
    // the sign-in page don't count there.
    window.history.pushState(null, "", "/abs/2401.01234")
    fireEvent.scroll(window)
    await wait(SETTLE_VISIBLE_MS - 500)
    expect(claims()).toHaveLength(0)

    await wait(500)
    expect(claims()).toEqual([["claimSiteIntro", { introId: "paper" }]])
  })

  it("shows only on its site's own pages, and waits for a scroll or click there", async () => {
    vi.mocked(matchSiteIntro).mockReturnValue({
      ...PAPER,
      pages: (pathname) => pathname.startsWith("/c/"),
    })
    window.history.replaceState(null, "", "/gpts")
    renderIntro()
    fireEvent.pointerDown(document.body)
    await wait(500)

    window.history.pushState(null, "", "/c/6a1f0c2e")
    await wait(SETTLE_VISIBLE_MS * 2)
    expect(claims()).toHaveLength(0)

    fireEvent.scroll(window)
    await wait(500)
    expect(claims()).toHaveLength(1)
  })

  async function showCard() {
    const view = renderIntro()
    fireEvent.scroll(window)
    await wait(SETTLE_VISIBLE_MS)
    expect(card()).toBeInTheDocument()
    vi.mocked(sendMessage).mockClear()
    return view
  }

  it("opens the feature in a new tab, and the card goes", async () => {
    await showCard()

    fireEvent.click(screen.getByRole("button", { name: "siteIntro.paper.action" }))

    expect(vi.mocked(sendMessage).mock.calls).toEqual([
      ["openPage", { url: PAPER.href, active: true }],
      ["reportSiteIntroAction", { introId: "paper", action: "open" }],
    ])
    expect(card()).toBeNull()
  })

  it("takes Hide tips to the switch that turns the cards off", async () => {
    await showCard()

    fireEvent.click(screen.getByRole("button", { name: "siteIntro.neverShow" }))

    expect(vi.mocked(sendMessage).mock.calls).toEqual([
      ["openOptionsPage", { route: "/advanced/simple-mode?section=site-intros" }],
      ["reportSiteIntroAction", { introId: "paper", action: "never" }],
    ])
    expect(card()).toBeNull()
  })

  it("closes with its × or Escape", async () => {
    await showCard()
    fireEvent.click(screen.getByRole("button", { name: "siteIntro.close" }))
    expect(card()).toBeNull()
    expect(vi.mocked(sendMessage).mock.calls).toEqual([
      ["reportSiteIntroAction", { introId: "paper", action: "close" }],
    ])

    document.body.innerHTML = ""
    await showCard()
    fireEvent.keyDown(screen.getByRole("button", { name: "siteIntro.close" }), { key: "Escape" })
    expect(card()).toBeNull()
  })

  it("goes at once when the cards are turned off while it shows", async () => {
    const { store } = await showCard()

    act(() => store.set(configAtom, { ...DEFAULT_CONFIG, siteIntros: { enabled: false } }))

    expect(card()).toBeNull()
  })

  it("sits under every selection layer, so it never covers a popover the reader opened", async () => {
    await showCard()

    expect(card()?.style.zIndex).toBe(String(UNASKED_CARD_Z_INDEX))
    for (const layer of Object.values(SELECTION_CONTENT_OVERLAY_LAYERS)) {
      expect(UNASKED_CARD_Z_INDEX).toBeLessThan(Number(layer.replace(/^z-/, "")))
    }
    // And over the annotation glosses, which belong to the page's text.
    expect(ANNOTATION_LAYER_Z_INDEX).toBeLessThan(UNASKED_CARD_Z_INDEX)
  })
})
