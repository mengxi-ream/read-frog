import { sendMessage } from "./message"
import { hasSidePanel, noteBrowserHasNoSidePanel, noteSidePanelCannotOpenHere } from "./side-panel"

let asked = false

/**
 * Asks the background, once per page, whether the panel can open for the tab, so that in a popup
 * window or an installed app's the selection card keeps its provider picker, annotation mode's
 * pill has no Ask Chat and the frog says the panel can't open there. The page can't tell by
 * itself: Chrome, Edge and Brave report a visible toolbar and `display-mode: browser` in a page's
 * own popup window.
 */
export function askWhetherPageCanShowSidePanel() {
  if (asked || !hasSidePanel()) return
  asked = true
  sendMessage("getTabSidePanelSupport", undefined).then(
    (support) => {
      if (support === "no-side-panel") noteBrowserHasNoSidePanel()
      else if (support === "not-browser-window") noteSidePanelCannotOpenHere()
    },
    () => {},
  )
}
