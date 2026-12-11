import type { Browser } from "#imports"
import { browser } from "#imports"
import { toastManager } from "@/components/ui/base-ui/toast"
import { getLocalConfig } from "@/utils/config/storage"
import { i18n } from "@/utils/i18n"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { isSiteEnabled } from "@/utils/site-control"

const log = createLogger("popup/diagnose-page")

/**
 * Whether Read Frog would run in the tab once the page loads again: the user has not turned
 * it off for the site, and the browser lets the extension into the page, which it does not
 * for its own pages, the extension store and sites the user or a policy keeps extensions off.
 */
async function canRunAfterRefresh(tabId: number, url: string): Promise<boolean> {
  try {
    if (!isSiteEnabled(url, await getLocalConfig())) return false
    await browser.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: () => {} })
    return true
  } catch {
    return false
  }
}

/** The popup closes with the refresh: the page needs a moment to load before it can answer. */
async function refreshTab(tabId: number): Promise<void> {
  await browser.tabs.reload(tabId).catch(() => {})
  window.close()
}

/**
 * Opens the page diagnosis on the page itself, then gets out of its way.
 *
 * Nothing on the page answering does not always mean Read Frog can't run there. A tab that was
 * open when the extension updated, or before it was installed, keeps no Read Frog of its own
 * until it loads again: Chrome and Edge do not put an extension's scripts back into open tabs.
 * There a refresh is the way out, so the popup offers one.
 */
export async function diagnoseCurrentPage(): Promise<void> {
  let tab: Browser.tabs.Tab | undefined
  try {
    ;[tab] = await browser.tabs.query({ active: true, currentWindow: true })
    if (tab?.id === undefined) throw new Error("No active tab")
    await sendMessage("togglePageTranslationDiagnostics", undefined, { tabId: tab.id, frameId: 0 })
    window.close()
    return
  } catch (error) {
    log.warn("Could not open the page diagnosis", { error })
  }

  const tabId = tab?.id
  if (tabId !== undefined && tab?.url && (await canRunAfterRefresh(tabId, tab.url))) {
    toastManager.add({
      type: "error",
      title: i18n.t("pageDiagnosis.refreshNeeded"),
      actionProps: {
        children: i18n.t("pageDiagnosis.refresh"),
        onClick: () => void refreshTab(tabId),
      },
    })
    return
  }
  toastManager.add({ type: "error", title: i18n.t("pageDiagnosis.unavailable") })
}
