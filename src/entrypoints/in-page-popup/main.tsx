import { connectToShell } from "@/utils/in-page-frame"
import { setupExtensionPageLogging } from "@/utils/logging/setup"
import { sendMessage } from "@/utils/message"
import { createPagePopupHost, followPopupInPage } from "../popup/host/page"
import { renderPopup } from "../popup/render"

setupExtensionPageLogging("in-page-popup")

void connectToShell(() => sendMessage("getInPagePopupHost")).then(async (connection) => {
  const root = await renderPopup(createPagePopupHost(connection))
  followPopupInPage(connection.port, root)
})
