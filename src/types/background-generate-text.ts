import type { ProviderRequestRouting } from "./hosted-request"
import type { BuiltInAiPromptDiagnostics } from "@/utils/hosted-ai/diagnostics"
import type { PromptInstructions } from "@/utils/prompts/instructions"
import type { PromptableProviderRef } from "@/utils/providers/provider-ref"

export type BackgroundGenerateTextPayload = ProviderRequestRouting<PromptableProviderRef> & {
  /** Blocks get Claude cache breakpoints on a BYOK request; see `InstructionBlocks`. */
  instructions: PromptInstructions
  prompt: string
  /**
   * Hosted billing idempotency key. Mint a fresh one per real model call — a
   * retry after an unusable answer is a new call, and reusing the key would
   * replay the original response.
   */
  requestId?: string
  /** Built-in AI only: what the prompt was made of, for the request's ledger row. */
  builtInAiDiagnostics?: BuiltInAiPromptDiagnostics
  /** Local providers only; hosted retries are the caller's business. */
  maxRetries?: number
}

export interface BackgroundGenerateTextResponse {
  text: string
}
