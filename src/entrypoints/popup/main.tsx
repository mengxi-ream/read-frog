import { setupExtensionPageLogging } from "@/utils/logging/setup"
import { toolbarPopupHost } from "./host/toolbar"
import { renderPopup } from "./render"

setupExtensionPageLogging("popup")

void renderPopup(toolbarPopupHost)
