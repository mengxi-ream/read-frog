import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { browser } from "#imports"
import { sendMessage } from "@/utils/message"
import background from "../index"
import { setupUninstallSurvey } from "../uninstall-survey"

// These need what a test doesn't have: IndexedDB, the toolbar and the website's URL.
vi.mock("../db-cleanup")
vi.mock("../mock-data")
vi.mock("../new-user-guide")
vi.mock("../pdf-reader-handoff")
vi.mock("../uninstall-survey")

// What the background uses and Firefox for Android doesn't have (MDN's compat data).
const MISSING_ON_FIREFOX_ANDROID = ["contextMenus", "identity", "sidePanel", "windows"] as const

describe("background startup", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => Response.json(null)),
    )
    for (const api of MISSING_ON_FIREFOX_ANDROID) {
      vi.spyOn(browser, api, "get").mockReturnValue(undefined as never)
    }
    // The fake browser throws when a listener is added to these.
    for (const event of [
      browser.cookies.onChanged,
      browser.permissions.onAdded,
      browser.runtime.onConnect,
      browser.webNavigation.onCommitted,
    ]) {
      vi.spyOn(event, "addListener").mockReturnValue(undefined)
    }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    fakeBrowser.reset()
  })

  it("answers the sign-in check in a browser without context menus", async () => {
    background.main()

    const url = "https://api.example.com/api/identity/get-session"
    await expect(sendMessage("backgroundFetch", { url })).resolves.toMatchObject({
      status: 200,
      body: "null",
    })
    // The last step of startup, after the context menu's items.
    await vi.waitFor(() => expect(setupUninstallSurvey).toHaveBeenCalled())
  })
})
