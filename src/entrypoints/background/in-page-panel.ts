import type { InPagePanelPush } from "@/utils/in-page-panel"
import type { onMessage, SidePanelToggleResult } from "@/utils/message"
import { storage } from "#imports"
import { readPageState } from "@/utils/chat/page-state"
import { getLocalConfig } from "@/utils/config/storage"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { isPhoneOrTabletBrowser, isSidePanelEnabled } from "@/utils/side-panel"
import { createTabTurns } from "./tab-turns"

const log = createLogger("background/in-page-panel")

/**
 * In `storage.session` while the tab's panel is open, and until the shell of the tab's next page
 * asks whether to open it again (`reopenToken`): the token the shell says hello to the panel with.
 */
function openPanelKey(tabId: number) {
  return `session:inPagePanel:${tabId}` as const
}

/** In `storage.session`, on a phone: the address of the page the tab's panel last loaded on. */
function panelPageKey(tabId: number) {
  return `session:inPagePanelPage:${tabId}` as const
}

/** In `storage.session`, for as long as the tab is open: the conversation its panel shows. */
function panelChatKey(tabId: number) {
  return `session:inPagePanelChat:${tabId}` as const
}

/** To the shell in the tab's top frame (content-runtime/side/in-page-panel.ts). */
const TOP_FRAME = { frameId: 0 } as const

/** Whether simple mode has the side panel on. A config that can't be read counts as on. */
async function isSidePanelOn(): Promise<boolean> {
  const config = await getLocalConfig()
  return config === null || isSidePanelEnabled(config)
}

/**
 * The side panel in a tab's page (utils/in-page-panel.ts), which the background opens and closes
 * through the shell in the page's top frame. It belongs to the tab it opened in, so each tab
 * keeps its own conversation. Where the page has no shell to show it (pages the browser keeps
 * extensions out of, sites Read Frog is turned off on), where its shell can't show it (pages their
 * server sandboxes), and while simple mode has the side panel off, nothing opens.
 */
export function createInPagePanels({
  sidePanelOn = isSidePanelOn,
}: { sidePanelOn?: () => Promise<boolean> } = {}) {
  /**
   * The tab's toggle or show in progress. Each waits for the one before: two at once would make
   * two tokens, and the panel the shell opens with one would ask for the other and never connect.
   */
  const inTurn = createTabTurns()

  /** The tab's token, made and kept before the shell is told, which loads the panel that asks. */
  async function tokenFor(tabId: number): Promise<{ token: string; isNew: boolean }> {
    const stored = await storage.getItem<string>(openPanelKey(tabId))
    if (stored) return { token: stored, isNew: false }
    const token = getRandomUUID()
    await storage.setItem(openPanelKey(tabId), token)
    return { token, isNew: true }
  }

  async function forget(tabId: number) {
    await storage.removeItem(openPanelKey(tabId))
  }

  return {
    toggle(tabId: number): Promise<SidePanelToggleResult> {
      return inTurn(tabId, async (): Promise<SidePanelToggleResult> => {
        if (!(await sidePanelOn())) {
          await forget(tabId)
          return { ok: false, reason: "toggle-failed" }
        }
        const { token, isNew } = await tokenFor(tabId)
        try {
          const action = await sendMessage("toggleInPagePanel", { token }, { tabId, ...TOP_FRAME })
          // "unavailable" on a page its server sandboxes.
          if (action !== "opened" && action !== "closed") {
            throw new Error("The page neither opened nor closed it")
          }
          if (action === "closed") await forget(tabId)
          return { ok: true, action }
        } catch (error) {
          if (isNew) await forget(tabId)
          log.warn("The page can't show the side panel", { error })
          return { ok: false, reason: "toggle-failed" }
        }
      })
    },

    /** Opens the tab's panel if it is closed, and hands it `pushes`. False where it can't show. */
    show(tabId: number, pushes: InPagePanelPush[] = []): Promise<boolean> {
      return inTurn(tabId, async () => {
        if (!(await sidePanelOn())) return false
        const { token, isNew } = await tokenFor(tabId)
        try {
          const shown = await sendMessage(
            "showInPagePanel",
            { token, pushes },
            { tabId, ...TOP_FRAME },
          )
          if (!shown) throw new Error("The page didn't show it")
          return true
        } catch (error) {
          if (isNew) await forget(tabId)
          log.warn("The page can't show the side panel", { error })
          return false
        }
      })
    },

    /**
     * The token of the tab's panel, for the tab's next page to open it again with. None once
     * simple mode has the side panel off: the tab forgets its panel then. On a phone it does on
     * any other page too, all of which the panel would cover.
     */
    async reopenToken(
      tabId: number,
      page: { url: string | undefined; reloaded: boolean },
    ): Promise<string | null> {
      const token = await storage.getItem<string>(openPanelKey(tabId))
      if (!token) return null
      const isAnotherPage =
        isPhoneOrTabletBrowser() &&
        !page.reloaded &&
        page.url !== (await storage.getItem<string>(panelPageKey(tabId)))
      if (isAnotherPage || !(await sidePanelOn())) {
        await forget(tabId)
        return null
      }
      return token
    },

    /**
     * Takes the panels of `tabIds` that are open off their pages, where the browser's own panel
     * serves their window now: tabs moved into a browser window from a popup or an app's window.
     */
    async giveWay(tabIds: number[]): Promise<void> {
      // One read for the window's tabs, in their order.
      const stored = await storage.getItems(tabIds.map(openPanelKey))
      const open = tabIds.filter((_, index) => stored[index]?.value)
      await Promise.all(
        open.map((tabId) =>
          inTurn(tabId, async () => {
            if (!(await storage.getItem<string>(openPanelKey(tabId)))) return
            await forget(tabId)
            await sendMessage("closeInPagePanel", undefined, { tabId, ...TOP_FRAME }).catch(
              () => {},
            )
          }),
        ),
      )
    },

    /** Hands `push` to the tab's panel if it is open. */
    async push(tabId: number, push: InPagePanelPush): Promise<void> {
      if (!(await storage.getItem<string>(openPanelKey(tabId)))) return
      await sendMessage("pushToInPagePanel", push, { tabId, ...TOP_FRAME }).catch(() => {})
    },

    /** Keeps the conversation the tab's panel opens on. An open panel is handed it by `show`. */
    async showConversation(tabId: number, chatId: string): Promise<void> {
      await storage.setItem(panelChatKey(tabId), chatId)
    },
  }
}

export type InPagePanels = ReturnType<typeof createInPagePanels>

interface TabsApi {
  onRemoved: { addListener: (callback: (tabId: number) => void) => void }
  onUpdated: {
    addListener: (
      callback: (
        tabId: number,
        changeInfo: { title?: string; url?: string },
        tab: { title?: string; url?: string },
      ) => void,
    ) => void
  }
}

/** What the shells and the panels in pages ask the background for. */
export function setupInPagePanelMessageHandler({
  panels,
  registerMessageHandler,
  tabs,
}: {
  panels: InPagePanels
  registerMessageHandler: typeof onMessage
  tabs: TabsApi | undefined
}) {
  registerMessageHandler("inPagePanelClosed", async ({ sender }) => {
    if (typeof sender.tab?.id === "number") await storage.removeItem(openPanelKey(sender.tab.id))
  })
  registerMessageHandler("getInPagePanelToReopen", async ({ sender, data }) => {
    if (typeof sender.tab?.id !== "number" || sender.frameId !== 0) return null
    return await panels.reopenToken(sender.tab.id, {
      url: sender.tab.url,
      reloaded: data.reloaded,
    })
  })
  registerMessageHandler("getInPagePanelHost", async ({ sender }) => {
    const tab = sender.tab
    if (typeof tab?.id !== "number" || typeof tab.windowId !== "number") return null
    const token = await storage.getItem<string>(openPanelKey(tab.id))
    if (!token) return null
    // Asked for each time the panel loads, on whichever page it is open.
    if (isPhoneOrTabletBrowser()) await storage.setItem(panelPageKey(tab.id), tab.url)
    return {
      tabId: tab.id,
      windowId: tab.windowId,
      token,
      page: { title: tab.title ?? "", url: tab.url ?? "" },
    }
  })
  registerMessageHandler("getInPagePanelChat", async ({ sender }) => {
    if (typeof sender.tab?.id !== "number") return null
    return await storage.getItem<string>(panelChatKey(sender.tab.id))
  })
  registerMessageHandler("setInPagePanelChat", async ({ sender, data }) => {
    if (typeof sender.tab?.id === "number") {
      await storage.setItem(panelChatKey(sender.tab.id), data.chatId)
    }
  })
  registerMessageHandler("readInPagePanelPageState", async ({ sender }) => {
    if (typeof sender.tab?.id !== "number") throw new Error("The panel's tab is unknown")
    return await readPageState(sender.tab.id)
  })
  // From any frame of a page with the runtime: the panel in it follows them.
  registerMessageHandler("sidePanelSelectionChanged", async ({ sender, data }) => {
    if (typeof sender.tab?.id === "number") {
      await panels.push(sender.tab.id, { kind: "selection", text: data.text })
    }
  })

  tabs?.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.title === undefined && changeInfo.url === undefined) return
    void panels.push(tabId, {
      kind: "page",
      page: { title: tab.title ?? "", url: tab.url ?? "" },
    })
  })
  tabs?.onRemoved.addListener((tabId) => {
    void storage.removeItems([openPanelKey(tabId), panelPageKey(tabId), panelChatKey(tabId)])
  })
}
