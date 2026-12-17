import { sendMessage } from "./message"
import { hasSidePanel, notePageCannotShowSidePanel } from "./side-panel"

let asked = false

/**
 * Asks the background, once per page, whether the tab can show the side panel, so that in a
 * popup window or an installed app's the frog translates, the selection card keeps its provider
 * picker and annotation mode's pill has no Ask Chat. The page can't tell by itself: Chrome, Edge
 * and Brave report a visible toolbar and `display-mode: browser` in a page's own popup window.
 */
export function askWhetherPageCanShowSidePanel() {
  if (asked || !hasSidePanel()) return
  asked = true
  sendMessage("canTabShowSidePanel", undefined).then(
    (canShow) => {
      if (!canShow) notePageCannotShowSidePanel()
    },
    () => {},
  )
}
