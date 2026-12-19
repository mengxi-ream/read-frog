import { connectToShell } from "@/utils/in-page-frame"
import { setupExtensionPageLogging } from "@/utils/logging/setup"
import { sendMessage } from "@/utils/message"
import { createPagePanelHost } from "../sidepanel/host/page"
import { renderSidePanel } from "../sidepanel/render"

setupExtensionPageLogging("in-page-panel")

void connectToShell(() => sendMessage("getInPagePanelHost")).then((connection) =>
  renderSidePanel(createPagePanelHost(connection)),
)
