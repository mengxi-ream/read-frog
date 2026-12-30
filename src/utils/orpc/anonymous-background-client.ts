import type { ContractRouterClient } from "@orpc/contract"
import type { contract } from "@read-frog/api-contract"
import { createORPCClient } from "@orpc/client"
import { RPCLink } from "@orpc/client/fetch"
import { ORPC_PREFIX } from "@read-frog/definitions"
import { env } from "@/env"

/**
 * The background's oRPC client for calls that must not tell the API who is calling: no
 * cookies, no session (Safari's own included), and no client-context header. Only
 * procedures that take no session answer through it.
 */
const link = new RPCLink({
  url: `${env.WXT_API_URL}${ORPC_PREFIX}`,
  headers: { "x-orpc-source": "extension" },
  fetch: (request, init) => fetch(request, { ...init, credentials: "omit" }),
})

export const anonymousBackgroundOrpcClient: ContractRouterClient<typeof contract> =
  createORPCClient(link)
