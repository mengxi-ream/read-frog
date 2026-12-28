import type { HostedAiModel } from "@read-frog/providers"
import type { HostedAiReasoningUse } from "./reasoning"
import type { HostedAiReasoning } from "./types"
import { isHostedAiReasoning, sanitizeHostedAiModels } from "@read-frog/providers"
import { dequal } from "dequal"
import { storage } from "#imports"
import { CONFIG_STORAGE_KEY } from "@/utils/constants/config-storage-key"
import { createLogger } from "@/utils/logging/logger"
import { getReplacedBuiltInAiModelId } from "./replaced-models"

const log = createLogger("hosted-ai/models")

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Local, so the last list survives the browser restarting: the options page,
 * the provider menus and the config migration's choices keep their model names
 * while status cannot be fetched.
 */
const STORED_MODELS_KEY = "local:hostedAiModels" as const

interface StoredHostedAiModels {
  models: HostedAiModel[]
  savedAt: number
}

/** The last model list this extension saw, or null when it has never seen one. */
export async function readStoredHostedAiModels(): Promise<HostedAiModel[] | null> {
  try {
    const stored = await storage.getItem<StoredHostedAiModels>(STORED_MODELS_KEY)
    return sanitizeHostedAiModels(stored?.models)
  } catch (error) {
    log.warn("Failed to read the stored model list", { error })
    return null
  }
}

/**
 * Keep the list for when status cannot be fetched. Every context that fetches
 * status saves what it got, so the write is skipped when nothing changed: each
 * one would otherwise wake every storage watcher for the same list.
 */
export async function storeHostedAiModels(models: readonly HostedAiModel[]): Promise<void> {
  try {
    const stored = await storage.getItem<StoredHostedAiModels>(STORED_MODELS_KEY)
    if (stored && dequal(stored.models, models)) {
      return
    }
    await storage.setItem<StoredHostedAiModels>(STORED_MODELS_KEY, {
      models: [...models],
      savedAt: Date.now(),
    })
  } catch (error) {
    log.warn("Failed to store the model list", { error })
  }
}

export function watchStoredHostedAiModels(
  callback: (models: HostedAiModel[] | null) => void,
): () => void {
  return storage.watch<StoredHostedAiModels>(STORED_MODELS_KEY, (stored) => {
    callback(sanitizeHostedAiModels(stored?.models))
  })
}

/** As `getHostedAiReasoningChoice`, from a config nothing has checked. */
function readLevel(models: unknown, modelId: string, use: HostedAiReasoningUse): unknown {
  const settings = isRecord(models) && Object.hasOwn(models, modelId) ? models[modelId] : undefined
  const reasoning = isRecord(settings) ? settings.reasoning : undefined
  if (isRecord(reasoning) && Object.hasOwn(reasoning, use)) {
    return reasoning[use]
  }
  const replacedModelId = getReplacedBuiltInAiModelId(modelId)
  return replacedModelId === undefined ? undefined : readLevel(models, replacedModelId, use)
}

/**
 * The reasoning level the user picked for one use of a model (a feature, an AI
 * action by its id, or the Translation Hub's own use), read straight from the
 * stored config. Raw on purpose: the background resolves this for every hosted
 * call, and parsing the whole config each time would cost far more than the one
 * field it needs. The value is checked against the levels this client knows, so
 * whatever is stored can never reach the request unvetted.
 */
export async function readHostedAiReasoningChoice(
  modelId: string,
  use: HostedAiReasoningUse,
): Promise<HostedAiReasoning | undefined> {
  try {
    const config = await storage.getItem<unknown>(`local:${CONFIG_STORAGE_KEY}`)
    const models =
      isRecord(config) && isRecord(config.builtInAi) ? config.builtInAi.models : undefined
    const level = readLevel(models, modelId, use)
    return isHostedAiReasoning(level) ? level : undefined
  } catch (error) {
    log.warn("Failed to read the reasoning level", { error })
    return undefined
  }
}
