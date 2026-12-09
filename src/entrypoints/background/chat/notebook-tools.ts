import type { ContractRouterClient } from "@orpc/contract"
import type { ChatTool, chatToolsContract } from "@read-frog/api-contract"
import type { NoteOriginInput } from "@read-frog/definitions"
import type { ToolSet } from "ai"
import type { ChatPageContext, ChatToolOutput } from "@/utils/chat/types"
import type { ExtensionORPCClientContext } from "@/utils/orpc/client-context"
import { toNoteOriginUrl } from "@read-frog/definitions"
import { dynamicTool, jsonSchema } from "ai"
import { digestSessionCookies, readApiSessionCookies } from "@/utils/auth/api-session"
import { PAGE_PART_MAX_TOKENS } from "@/utils/chat/read-page"
import { truncateToTokens } from "@/utils/chat/tokens"
import { toToolArguments } from "@/utils/chat/tool-input"
import { createLogger } from "@/utils/logging/logger"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"
import { toToolModelOutput } from "./tool-output"

const log = createLogger("background/chat/notebook-tools")

// `chatTools` is served on the API's RPC route beside `contract`, which does
// not include it (see the contract's chat-tools.ts).
const chatTools = (
  backgroundOrpcClient as unknown as ContractRouterClient<
    { chatTools: typeof chatToolsContract },
    ExtensionORPCClientContext
  >
).chatTools

/**
 * How long a tool list is used before it is asked for again. The tools are
 * part of what a provider caches, so within a conversation they should not
 * change; across conversations a new one reaches the model within this.
 */
const TOOL_LIST_TTL_MS = 10 * 60_000
/**
 * The background's oRPC client has no timeout of its own, and a turn does not
 * wait on a tool list that never comes: it runs on any provider, the user's
 * own too, and those answer about the page without Read Frog's API.
 */
const TOOL_LIST_TIMEOUT_MS = 5_000

let cachedList: { session: string | null; tools: ChatTool[]; listedAt: number } | null = null

function isUnauthorized(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "UNAUTHORIZED"
  )
}

/**
 * The notebook and review tools the server offers this account, or none when
 * nobody is signed in: a signed-out Chat still answers about the page. Listed
 * again when the session changes, since the list is per account.
 *
 * Null when the list could not be had: the request failed, it did not come in
 * time, or `signal`, the turn's, stopped the wait. That says nothing of who is
 * signed in, so the turn must not tell the user to sign in for it. The list
 * the account last had stands in where there is one.
 *
 * Every tool is given to the model, the ones that change or delete notes
 * among them, and a call runs without the user confirming it: the system
 * prompt is what keeps a page from talking the model into one.
 */
export async function listNotebookTools(signal: AbortSignal): Promise<ChatTool[] | null> {
  const cookies = await readApiSessionCookies()
  // Signed out: the server could only refuse, so it is not asked.
  if (cookies?.length === 0) return []
  const session = cookies === null ? null : await digestSessionCookies(cookies)
  const lastListed = cachedList?.session === session ? cachedList : null
  if (lastListed && Date.now() - lastListed.listedAt < TOOL_LIST_TTL_MS) return lastListed.tools
  const controller = new AbortController()
  const stop = () => controller.abort()
  const timer = setTimeout(stop, TOOL_LIST_TIMEOUT_MS)
  signal.addEventListener("abort", stop)
  if (signal.aborted) stop()
  try {
    const { tools } = await chatTools.list(undefined, { signal: controller.signal })
    cachedList = { session, tools, listedAt: Date.now() }
    return cachedList.tools
  } catch (error) {
    // The server's word that nobody is signed in, whatever the cookies say.
    if (isUnauthorized(error)) {
      if (lastListed) cachedList = null
      return []
    }
    if (!signal.aborted) log.warn("Could not list the notebook tools", { error })
    // A failed listing is not kept: the next turn asks again.
    return lastListed?.tools ?? null
  } finally {
    clearTimeout(timer)
    signal.removeEventListener("abort", stop)
  }
}

function toNoteOrigin(page: ChatPageContext | null): NoteOriginInput | undefined {
  const url = page ? toNoteOriginUrl(page.url) : null
  if (!page || !url) return undefined
  const title = page.title.trim()
  return { kind: "webpage", url, ...(title && { title }) }
}

function resultText(content: readonly { type: string; text?: unknown }[]): string {
  const text = content
    .flatMap((block) =>
      block.type === "text" && typeof block.text === "string" ? [block.text] : [],
    )
    .join("\n")
  const shown = truncateToTokens(text, PAGE_PART_MAX_TOKENS)
  if (shown.length === text.length) return text
  return `${shown}\n[…the result is longer than this. Ask for fewer items at a time, or for the next page.]`
}

/**
 * The server's tools as the AI SDK runs them: each call goes to
 * `chatTools.call` with the user's session. `page` is the page the message
 * came from, which the server records as the origin of the notes a call
 * creates; the model cannot set it.
 */
export function createNotebookTools(
  definitions: readonly ChatTool[],
  context: { page: ChatPageContext | null },
): ToolSet {
  const origin = toNoteOrigin(context.page)
  const tools: ToolSet = {}
  for (const definition of definitions) {
    tools[definition.name] = dynamicTool({
      description: definition.description,
      title: definition.annotations?.title ?? definition.title,
      inputSchema: jsonSchema(definition.inputSchema),
      execute: async (input, { abortSignal }): Promise<ChatToolOutput> => {
        try {
          const result = await chatTools.call(
            { name: definition.name, arguments: toToolArguments(input), origin },
            { signal: abortSignal },
          )
          return { text: resultText(result.content), ...(result.isError && { isError: true }) }
        } catch (error) {
          if (abortSignal?.aborted) throw error
          log.warn("A notebook tool failed", { tool: definition.name, error })
          return {
            text: isUnauthorized(error)
              ? "The user is not signed in to Read Frog, so their notebooks cannot be reached. Tell them to sign in from the side panel's account button."
              : "The call did not reach Read Frog's server. Tell the user it failed, and offer to try again.",
            isError: true,
          }
        }
      },
      toModelOutput: toToolModelOutput,
    })
  }
  return tools
}
