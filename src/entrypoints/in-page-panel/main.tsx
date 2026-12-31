import { connectToShell } from "@/utils/in-page-frame"
import { setupExtensionPageLogging } from "@/utils/logging/setup"
import { sendMessage } from "@/utils/message"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { createPagePanelHost } from "../sidepanel/host/page"
import { renderSidePanel } from "../sidepanel/render"
import { keepScrollInPanel } from "./keep-scroll"

setupExtensionPageLogging("in-page-panel")
if (isPhoneOrTabletBrowser()) keepScrollInPanel()

void connectToShell(() => sendMessage("getInPagePanelHost")).then((connection) =>
  renderSidePanel(createPagePanelHost(connection)),
)
