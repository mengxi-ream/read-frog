import type { PageToolsFeature, PageToolsRequest } from "@read-frog/definitions"
import type { Config } from "@/types/config/config"
import type { ChatFollowUpResult } from "@/utils/chat/types"
import {
  PAGE_TOOLS_ASK_CHAT_RESULT_TYPE,
  PAGE_TOOLS_ASK_CHAT_TYPE,
  PAGE_TOOLS_FEATURES,
  PAGE_TOOLS_PROTOCOL_VERSION,
  PAGE_TOOLS_SAVE_WORDS_STATE_TYPE,
  PAGE_TOOLS_SAVE_WORDS_TYPE,
  pageToolsRequestSchema,
} from "@read-frog/definitions"
import { supportsHighlightApi } from "@/utils/annotate/marks"
import { getLocalConfig } from "@/utils/config/storage"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { isFeatureOn } from "@/utils/features"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { deliverPageToolsRequest, postToPage } from "@/utils/page-tools"
import { isSidePanelEnabled } from "@/utils/side-panel"
import { isSiteEnabled } from "@/utils/site-control"

const log = createLogger("guide.content/page-tools")

const IS_THERE: Record<PageToolsFeature, (config: Config) => boolean> = {
  difficultWords: (config) => isFeatureOn(config, "difficultWords") && supportsHighlightApi(),
  marks: () => true,
  chat: isSidePanelEnabled,
}

/** What the page can ask for, as the user's settings and this browser have it now. */
export async function readPageToolsFeatures(): Promise<PageToolsFeature[]> {
  try {
    const config = (await getLocalConfig()) ?? DEFAULT_CONFIG
    // Turned off on this site, the runtime that has the tools never loads.
    if (!isSiteEnabled(window.location.href, config)) return []
    return PAGE_TOOLS_FEATURES.filter((feature) => IS_THERE[feature](config))
  } catch (error) {
    log.warn("Could not read which features are on", { error })
    return []
  }
}

/** The page's request, or `null` for any other message or a newer protocol. */
export function parsePageToolsRequest(
  event: { data: unknown; source: unknown },
  pageWindow: unknown,
): PageToolsRequest | null {
  if (event.source !== pageWindow) return null
  const parsed = pageToolsRequestSchema.safeParse(event.data)
  if (!parsed.success || parsed.data.protocolVersion > PAGE_TOOLS_PROTOCOL_VERSION) return null
  return parsed.data
}

/**
 * Asked of what costs the reader an answer of the AI each time: a script has no activation to send
 * its request with. Not of the marks, whose meanings can cost one too: the page hands them over
 * by itself, as it loads.
 */
function isReadersPress(): boolean {
  return navigator.userActivation?.isActive ?? false
}

async function askChat(question: string): Promise<ChatFollowUpResult> {
  if (!isReadersPress() || question.trim() === "") return { ok: false }
  // Switched off since the page asked, Chat would write an answer nobody can open.
  if (!(await readPageToolsFeatures()).includes("chat")) return { ok: false }
  try {
    return await sendMessage("chatFollowUp", { question })
  } catch (error) {
    log.error("Could not send the page's question to Chat", { error })
    return { ok: false }
  }
}

export async function handlePageToolsRequest(request: PageToolsRequest): Promise<void> {
  if (request.type === PAGE_TOOLS_SAVE_WORDS_TYPE && !isReadersPress()) {
    postToPage({
      type: PAGE_TOOLS_SAVE_WORDS_STATE_TYPE,
      data: { requestId: request.data.requestId, status: "blocked", saved: [], failed: [] },
    })
    return
  }
  if (request.type !== PAGE_TOOLS_ASK_CHAT_TYPE) {
    deliverPageToolsRequest(request)
    return
  }
  const { requestId, question } = request.data
  const result = await askChat(question)
  postToPage({
    type: PAGE_TOOLS_ASK_CHAT_RESULT_TYPE,
    data: { requestId, sent: result.ok, shown: result.ok && result.shown },
  })
}
