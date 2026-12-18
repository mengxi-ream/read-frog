import { setupExtensionPageLogging } from "@/utils/logging/setup"
import { browserPanelHost } from "./host/browser"
import { renderSidePanel } from "./render"

setupExtensionPageLogging("sidepanel")

void renderSidePanel(browserPanelHost)
