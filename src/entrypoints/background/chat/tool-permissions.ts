import type { ToolPermissionChoices } from "@/utils/chat/permissions"
import type { ChatToolCatalog } from "@/utils/chat/types"
import { toolEffect } from "@/utils/chat/permissions"
import { getLocalConfig } from "@/utils/config/storage"
import { createActionTools } from "./action-tools"
import { listNotebookTools } from "./notebook-tools"
import { createPageTools } from "./page-tools"
import { createWebTools } from "./web-tools"

/** What the user chose for Chat's tools, read when a turn starts. */
export async function readToolPermissionChoices(): Promise<ToolPermissionChoices> {
  const config = await getLocalConfig()
  return config?.chat.toolPermissions ?? {}
}

/**
 * Every tool Chat can give its model, for the options page to set each: the
 * page's, the web's, the AI actions', and the notebook tools the server offers
 * the account signed in.
 */
export async function listChatTools(): Promise<ChatToolCatalog> {
  const notebookTools = await listNotebookTools(new AbortController().signal)
  return {
    tools: [
      ...createPageTools({ tabId: null, expected: null }).map(({ name, effect }) => ({
        name,
        effect,
        source: "page" as const,
      })),
      ...createWebTools({ conversation: () => [] }).map(({ name, effect }) => ({
        name,
        effect,
        source: "web" as const,
      })),
      ...createActionTools({
        conversation: () => [],
        readPageText: async () => "",
        mayReadPage: false,
      }).map(({ name, effect }) => ({ name, effect, source: "action" as const })),
      ...(notebookTools ?? []).map((tool) => ({
        name: tool.name,
        title: tool.annotations?.title ?? tool.title,
        effect: toolEffect(tool.annotations),
        source: "notebook" as const,
      })),
    ],
    notebooksUnreachable: notebookTools === null,
  }
}
