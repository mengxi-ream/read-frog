import { kebabCase } from "case-anything"
import { defineContentScript } from "#imports"
import { env } from "@/env"
import { base64ToBytes } from "@/utils/base64"
import { getLocalConfig, setLocalConfig } from "@/utils/config/storage"
import { APP_NAME, EXTENSION_VERSION } from "@/utils/constants/app"
import {
  getGuideDictionaryNotebaseState,
  startGuideDictionaryNotebaseTracking,
} from "@/utils/guide/dictionary-notebase"
import {
  getGuideTargetLanguageAnswer,
  resolveGuideTargetLanguage,
} from "@/utils/guide/target-language"
import { createLogger } from "@/utils/logging/logger"
import { setupContentScriptLogging } from "@/utils/logging/setup"
import { onMessage, sendMessage } from "@/utils/message"
import { createExtensionStatusResponse } from "./extension-status"
import { handlePageToolsRequest, parsePageToolsRequest, readPageToolsFeatures } from "./page-tools"
import { answerPdfReaderHandoffRequest, parsePdfReaderHandoffRequest } from "./pdf-reader-handoff"

const log = createLogger("guide.content")

export default defineContentScript({
  matches: env.WXT_OFFICIAL_SITE_ORIGINS.map((origin: string) => `${origin}/*`),
  async main() {
    setupContentScriptLogging()

    onMessage("pinStateChanged", (msg) => {
      window.postMessage({ source: `${kebabCase(APP_NAME)}-ext`, ...msg }, "*")
    })

    onMessage("guideDictionaryNotebaseStateChanged", (msg) => {
      window.postMessage({ source: `${kebabCase(APP_NAME)}-ext`, ...msg }, "*")
    })

    window.addEventListener("message", async (e) => {
      if (e.source !== window) return

      const extensionStatusResponse = createExtensionStatusResponse(e, window, EXTENSION_VERSION)
      if (extensionStatusResponse) {
        // In the one answer the page takes: it settles on the first.
        extensionStatusResponse.data.features = await readPageToolsFeatures()
        window.postMessage(extensionStatusResponse, window.location.origin)
        return
      }

      // The PDF reader or PDF translation asking for the PDF its tab brought from the browser's
      // own viewer.
      const pdfHandoffRequest = parsePdfReaderHandoffRequest(e, window)
      if (pdfHandoffRequest) {
        const { message, transfer } = await answerPdfReaderHandoffRequest(pdfHandoffRequest, {
          claim: (handoffId) => sendMessage("claimPdfReaderHandoff", { handoffId }),
          read: async (handoffId, offset) =>
            base64ToBytes(
              (await sendMessage("readPdfReaderHandoff", { handoffId, offset })).base64,
            ),
        })
        log.info("Answered a PDF reader handoff", { type: message.type })
        window.postMessage(message, window.location.origin, transfer)
        return
      }

      const pageToolsRequest = parsePageToolsRequest(e, window)
      if (pageToolsRequest) {
        await handlePageToolsRequest(pageToolsRequest)
        return
      }

      const { source, type } = e.data || {}
      if (source !== "read-frog-page") return

      if (type === "getPinState") {
        const isPinned = await sendMessage("getPinState", undefined)
        window.postMessage(
          { source: `${kebabCase(APP_NAME)}-ext`, type: "getPinState", data: { isPinned } },
          "*",
        )
      } else if (type === "startGuideDictionaryNotebaseTracking") {
        const state = await startGuideDictionaryNotebaseTracking(window.location.href)
        window.postMessage(
          {
            source: `${kebabCase(APP_NAME)}-ext`,
            type: "getGuideDictionaryNotebaseState",
            data: state,
          },
          "*",
        )
      } else if (type === "getGuideDictionaryNotebaseState") {
        const state = await getGuideDictionaryNotebaseState()
        window.postMessage(
          {
            source: `${kebabCase(APP_NAME)}-ext`,
            type: "getGuideDictionaryNotebaseState",
            data: state,
          },
          "*",
        )
      } else {
        const config = await getLocalConfig()
        if (!config) return

        if (type === "setTargetLanguage") {
          const targetCode = resolveGuideTargetLanguage(e.data)
          if (!targetCode) {
            log.warn("guide setTargetLanguage ignored: missing or invalid language code", {
              data: e.data,
            })
            return
          }
          // If we set storage too early, react of side content has not been mounted yet,
          // so this set storage will not trigger the watch of storage adapter of atom in react of side content
          // i.e. the side content will not be updated with the new config
          // thus extract query will set the target language back to initial config when it call setLanguage
          await new Promise((resolve) => setTimeout(resolve, 500))
          // Through the checked write: a stored config that needed repairs is
          // kept in the backups first, and the meta moves with it.
          await setLocalConfig({
            ...config,
            language: { ...config.language, targetCode },
          })
        } else if (type === "getTargetLanguage") {
          window.postMessage(
            {
              source: `${kebabCase(APP_NAME)}-ext`,
              type: "getTargetLanguage",
              data: getGuideTargetLanguageAnswer(config.language.targetCode),
            },
            "*",
          )
        }
      }
    })
  },
})
