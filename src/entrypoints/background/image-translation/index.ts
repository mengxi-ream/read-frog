import type { Browser } from "#imports"
import type {
  ImageTranslationPortRequest,
  ImageTranslationPortResponse,
} from "@/utils/image-translation/protocol"
import { IMAGE_TRANSLATION_PORT_NAME } from "@/utils/image-translation/protocol"
import { createLogger } from "@/utils/logging/logger"
import { onMessage } from "@/utils/message"
import { forgetPlan, getPlan } from "./plan"
import { translatePicture } from "./translate"

const log = createLogger("background/image-translation")

/** The port one picture's translation runs over; false for a port of something else. */
export function dispatchImageTranslationPort(port: Browser.runtime.Port): boolean {
  if (port.name !== IMAGE_TRANSLATION_PORT_NAME) return false
  const closed = new AbortController()
  const post = (message: ImageTranslationPortResponse) => {
    if (!closed.signal.aborted) port.postMessage(message)
  }
  port.onMessage.addListener((message: ImageTranslationPortRequest) => {
    if (message?.type !== "translate") return
    void translatePicture(message, closed.signal, port.sender?.tab)
      .then(async (answer) => {
        if ("result" in answer) {
          post({ type: "result", result: answer.result })
          return
        }
        // The plan kept here let it through, or none was.
        if (answer.failure.kind === "plan") await forgetPlan()
        post({ type: "failure", failure: answer.failure })
      })
      .catch((error: unknown) => {
        if (closed.signal.aborted) return
        log.error("A picture failed unexpectedly", { error })
        post({ type: "failure", failure: { kind: "failed" } })
      })
  })
  port.onDisconnect.addListener(() => closed.abort())
  return true
}

export function setupImageTranslationHandlers(): void {
  onMessage("getImageTranslationPlan", ({ data }) => getPlan(data.fresh))
}
