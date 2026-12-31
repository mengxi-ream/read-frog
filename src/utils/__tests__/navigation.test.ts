import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { browser } from "#imports"
import {
  buildAddCustomActionOptionsRoute,
  buildConnectedAppRoute,
  buildCustomActionOptionsRoute,
  buildProviderConfigRoute,
  buildProviderTypeConfigRoute,
  closePopupIfHere,
  consumeCustomActionDeepLink,
  CUSTOM_ACTION_ADD_QUERY_PARAM,
  getConnectedAppCardId,
  getRequestedProviderType,
  openInNewTab,
  openMailTo,
  openOptionsPage,
  shouldHighlightApiKey,
} from "../navigation"

describe("navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    browser.runtime.openOptionsPage = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    browser.tabs.create = vi.fn<(...args: any[]) => any>().mockResolvedValue({})
  })

  it("opens the options page as an extension tab", async () => {
    await openOptionsPage()

    expect(browser.tabs.create).toHaveBeenCalledWith({
      active: true,
      url: "chrome-extension://test-extension-id/options.html",
    })
    expect(browser.runtime.openOptionsPage).not.toHaveBeenCalled()
  })

  it("falls back to the runtime API when opening an extension tab fails", async () => {
    browser.tabs.create = vi.fn<(...args: any[]) => any>().mockRejectedValue(new Error("failed"))

    await openOptionsPage()

    expect(browser.runtime.openOptionsPage).toHaveBeenCalledOnce()
  })

  it("opens the options page with a hash route", async () => {
    await openOptionsPage({ route: "/custom-actions?actionId=action-1" })

    expect(browser.runtime.openOptionsPage).not.toHaveBeenCalled()
    expect(browser.tabs.create).toHaveBeenCalledWith({
      active: true,
      url: "chrome-extension://test-extension-id/options.html#/custom-actions?actionId=action-1",
    })
  })
})

describe("openMailTo", () => {
  const FIREFOX_ANDROID = "Mozilla/5.0 (Android 16; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0"
  const MAIL = "mailto:help@example.com"

  beforeEach(() => {
    vi.clearAllMocks()
    browser.tabs.create = vi.fn<(...args: any[]) => any>().mockResolvedValue({})
    browser.tabs.query = vi.fn<(...args: any[]) => any>().mockResolvedValue([{ id: 7 }])
    browser.extension.getViews = vi.fn<(...args: any[]) => any>().mockReturnValue([])
    browser.scripting.executeScript = vi.fn<(...args: any[]) => any>().mockResolvedValue([])
    vi.stubGlobal("window", { close: vi.fn<() => void>() })
    vi.stubEnv("BROWSER", "firefox")
    vi.stubGlobal("navigator", { userAgent: FIREFOX_ANDROID })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it("opens a tab on a computer", async () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:162.0)" })
    await openMailTo("help@example.com")
    expect(browser.tabs.create).toHaveBeenCalledExactlyOnceWith({ url: MAIL })
  })

  it("leaves it to the web page in Firefox on Android, whose new tab would be a website", async () => {
    await openMailTo("help@example.com")
    expect(browser.scripting.executeScript).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ target: { tabId: 7 }, args: [MAIL] }),
    )
    expect(browser.tabs.create).not.toHaveBeenCalled()
    expect(window.close).toHaveBeenCalledOnce()
  })

  it("opens our own page with the address where no web page can", async () => {
    vi.mocked(browser.scripting.executeScript).mockRejectedValue(new Error("Missing permission"))
    await openMailTo("help@example.com")
    expect(browser.tabs.create).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ url: expect.stringContaining("options.html#/help-and-community") }),
    )
  })
})

describe("openOptionsPage in the popup", () => {
  const popup = { close: vi.fn<() => void>() }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal("window", popup)
    browser.extension.getViews = vi.fn<(...args: any[]) => any>(() => [popup])
    browser.runtime.openOptionsPage = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    browser.tabs.create = vi.fn<(...args: any[]) => any>().mockResolvedValue({})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ["the tab", () => {}],
    [
      "the browser's own way in",
      () => {
        browser.tabs.create = vi
          .fn<(...args: any[]) => any>()
          .mockRejectedValue(new Error("failed"))
      },
    ],
  ])("closes the popup, which phones leave in front, after %s opened", async (_, arrange) => {
    arrange()

    await openOptionsPage()

    expect(popup.close).toHaveBeenCalledOnce()
  })

  it("leaves the popup open when the page couldn't be opened", async () => {
    browser.tabs.create = vi.fn<(...args: any[]) => any>().mockRejectedValue(new Error("failed"))
    browser.runtime.openOptionsPage = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(new Error("failed"))

    await expect(openOptionsPage()).rejects.toThrow("failed")

    expect(popup.close).not.toHaveBeenCalled()
  })
})

describe("openInNewTab", () => {
  const PAGE_URL = "https://www.readfrog.app/log-in"
  /** The page `openInNewTab` runs in. */
  const page = { close: vi.fn<() => void>() }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal("window", page)
    browser.tabs.create = vi.fn<(...args: any[]) => any>().mockResolvedValue({})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("opens the page in a new tab, then closes the popup it was called in", async () => {
    browser.extension.getViews = vi.fn<(...args: any[]) => any>(() => [page])

    await openInNewTab(PAGE_URL)

    expect(browser.tabs.create).toHaveBeenCalledExactlyOnceWith({ url: PAGE_URL })
    expect(browser.extension.getViews).toHaveBeenCalledWith({ type: "popup" })
    expect(page.close).toHaveBeenCalledOnce()
    expect(vi.mocked(browser.tabs.create).mock.invocationCallOrder[0]).toBeLessThan(
      page.close.mock.invocationCallOrder[0]!,
    )
  })

  it.each([
    ["no popup is open", []],
    ["the popup is open but this page is a tab", [{ close: vi.fn<() => void>() }]],
  ])("leaves a page in a tab open when %s", async (_, popups) => {
    browser.extension.getViews = vi.fn<(...args: any[]) => any>(() => popups)

    await openInNewTab(PAGE_URL)

    expect(browser.tabs.create).toHaveBeenCalledExactlyOnceWith({ url: PAGE_URL })
    expect(page.close).not.toHaveBeenCalled()
  })

  it("leaves the popup open when the tab couldn't be opened", async () => {
    browser.extension.getViews = vi.fn<(...args: any[]) => any>(() => [page])
    browser.tabs.create = vi.fn<(...args: any[]) => any>().mockRejectedValue(new Error("failed"))

    await expect(openInNewTab(PAGE_URL)).rejects.toThrow("failed")

    expect(page.close).not.toHaveBeenCalled()
  })
})

describe("closePopupIfHere", () => {
  it("does nothing in a content script, which has no `getViews`", () => {
    const page = { close: vi.fn<() => void>() }
    vi.stubGlobal("window", page)
    browser.extension.getViews = undefined as never

    closePopupIfHere()

    expect(page.close).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})

describe("provider config routes", () => {
  it("addresses a provider by id", () => {
    expect(buildProviderConfigRoute("provider-1")).toBe(
      "/api-providers?section=provider-config&provider=provider-1",
    )
  })

  it("addresses a provider by type", () => {
    expect(buildProviderTypeConfigRoute("openai")).toBe(
      "/api-providers?section=provider-config&providerType=openai",
    )
  })

  it("asks for the API key highlight only when requested", () => {
    expect(buildProviderTypeConfigRoute("openai", { highlightApiKey: true })).toBe(
      "/api-providers?section=provider-config&providerType=openai&highlight=apiKey",
    )
    expect(buildProviderConfigRoute("provider-1", { highlightApiKey: false })).not.toContain(
      "highlight",
    )
  })

  it("reads back what it wrote", () => {
    const search = new URL(
      `https://x${buildProviderTypeConfigRoute("deepseek", { highlightApiKey: true })}`,
    ).search

    expect(getRequestedProviderType(search)).toBe("deepseek")
    expect(shouldHighlightApiKey(search)).toBe(true)
  })

  it("treats a blank or absent provider type as no request", () => {
    expect(getRequestedProviderType("?providerType=%20%20")).toBeNull()
    expect(getRequestedProviderType("?section=provider-config")).toBeNull()
  })

  it("highlights nothing for an unknown highlight target", () => {
    expect(shouldHighlightApiKey("?highlight=password")).toBe(false)
    expect(shouldHighlightApiKey("")).toBe(false)
  })
})

describe("custom action routes", () => {
  it("builds the route-only form, with and without a tab", () => {
    expect(buildCustomActionOptionsRoute("action 1")).toBe("/custom-actions?actionId=action%201")
    expect(buildCustomActionOptionsRoute("action-1", { tab: "save" })).toBe(
      "/custom-actions?actionId=action-1&tab=save",
    )
    expect(buildCustomActionOptionsRoute("action-1", { tab: "save", card: "anki" })).toBe(
      "/custom-actions?actionId=action-1&tab=save&card=anki",
    )
  })

  it("builds the full options page form", () => {
    expect(buildCustomActionOptionsRoute("action-1", { tab: "save", full: true })).toBe(
      "/options.html#/custom-actions?actionId=action-1&tab=save",
    )
    expect(buildCustomActionOptionsRoute("a&b", { full: true })).toBe(
      "/options.html#/custom-actions?actionId=a%26b",
    )
  })

  it("reads back what it wrote", () => {
    const route = buildCustomActionOptionsRoute("a&b c", { tab: "save", card: "notebase" })
    const search = route.slice(route.indexOf("?"))

    expect(consumeCustomActionDeepLink(search)).toEqual({
      actionId: "a&b c",
      tab: "save",
      card: "notebase",
      app: null,
      intent: null,
      remainingSearch: "",
    })
  })

  it("links to the add action dialog, and strips that param too", () => {
    const route = buildAddCustomActionOptionsRoute()
    const search = route.slice(route.indexOf("?"))

    expect(route.startsWith("/custom-actions?")).toBe(true)
    expect(new URLSearchParams(search).has(CUSTOM_ACTION_ADD_QUERY_PARAM)).toBe(true)
    expect(consumeCustomActionDeepLink(search)).toEqual({
      actionId: null,
      tab: null,
      card: null,
      app: null,
      intent: null,
      remainingSearch: "",
    })
  })

  it("strips its own params and keeps the rest", () => {
    expect(
      consumeCustomActionDeepLink("?section=custom-actions&actionId=x&tab=config&addAction=1"),
    ).toEqual({
      actionId: "x",
      tab: "config",
      card: null,
      app: null,
      intent: null,
      remainingSearch: "?section=custom-actions",
    })
  })

  it("is a no-op the second time, so a link is applied once", () => {
    const first = consumeCustomActionDeepLink("?actionId=x&tab=save&section=s")

    expect(first?.remainingSearch).toBe("?section=s")
    expect(consumeCustomActionDeepLink(first!.remainingSearch)).toBeNull()
    expect(consumeCustomActionDeepLink("")).toBeNull()
  })

  it("drops a tab it does not know, and a blank action id", () => {
    expect(consumeCustomActionDeepLink("?actionId=%20&tab=layout")).toEqual({
      actionId: null,
      tab: null,
      card: null,
      app: null,
      intent: null,
      remainingSearch: "",
    })
    expect(consumeCustomActionDeepLink("?tab=save")?.tab).toBe("save")
  })

  it("opens the Notebase card for links made when the Save to tab was the Notebase tab", () => {
    expect(consumeCustomActionDeepLink("?actionId=x&tab=notebase")).toMatchObject({
      tab: "save",
      card: "notebase",
    })
  })

  it("opens a card only on the Save to tab, and only one it knows", () => {
    expect(consumeCustomActionDeepLink("?actionId=x&tab=save&card=anki")?.card).toBe("anki")
    expect(consumeCustomActionDeepLink("?actionId=x&tab=save&card=dropbox")?.card).toBeNull()
    expect(consumeCustomActionDeepLink("?actionId=x&tab=config&card=anki")).toMatchObject({
      tab: "config",
      card: null,
      remainingSearch: "",
    })
  })
})

describe("connected app routes", () => {
  it("links to the app's card and keeps the section for the page to scroll to", () => {
    const route = buildConnectedAppRoute("anki")
    const search = route.slice(route.indexOf("?"))

    expect(route.startsWith("/custom-actions?")).toBe(true)
    expect(consumeCustomActionDeepLink(search)).toEqual({
      actionId: null,
      tab: null,
      card: null,
      app: "anki",
      intent: null,
      remainingSearch: `?section=${getConnectedAppCardId("anki")}`,
    })
  })

  it("carries what the link is for and the action it is for", () => {
    const route = buildConnectedAppRoute("maimemo", { intent: "enable", actionId: "a b" })

    expect(consumeCustomActionDeepLink(route.slice(route.indexOf("?")))).toMatchObject({
      actionId: "a b",
      app: "maimemo",
      intent: "enable",
    })
  })

  it("drops an app or intent it does not know", () => {
    expect(consumeCustomActionDeepLink("?app=notion&intent=delete")).toMatchObject({
      app: null,
      intent: null,
    })
  })
})
