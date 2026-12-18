import { setupExtensionPageLogging } from "@/utils/logging/setup"
import { connectToShell, createPagePanelHost } from "../sidepanel/host/page"
import { renderSidePanel } from "../sidepanel/render"

setupExtensionPageLogging("in-page-panel")

void connectToShell().then((connection) => renderSidePanel(createPagePanelHost(connection)))
