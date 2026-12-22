// TEMPORARY, with ./contract.ts: the manga procedures until `@read-frog/api-contract` publishes
// them. Then `backgroundOrpcClient.manga` replaces this client, and `GATED_FEATURES.manga` of
// `@read-frog/definitions` the key below.
import type { ContractRouterClient } from "@orpc/contract"
import type { GatedFeatureKey } from "@read-frog/definitions"
import type { ExtensionORPCClientContext } from "@/utils/orpc/client-context"
import { createORPCClient } from "@orpc/client"
import { backgroundOrpcLink } from "@/utils/orpc/background-client"
import { mangaContract } from "./contract"

export const mangaOrpcClient: ContractRouterClient<
  { manga: typeof mangaContract },
  ExtensionORPCClientContext
> = createORPCClient(backgroundOrpcLink)

export const MANGA_GATED_FEATURE_KEY = "manga" as GatedFeatureKey
