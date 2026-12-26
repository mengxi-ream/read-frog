import type { LLMProviderConfig, ProviderConfig } from "@read-frog/providers"
import { isLLMProviderConfig, resolveModelId } from "@read-frog/providers"

export type QwenMtProviderConfig = Extract<
  LLMProviderConfig,
  { provider: "alibaba" | "openai-compatible" }
>

const QWEN_MT_MODEL_RE = /^qwen-mt-/i

/**
 * Alibaba's Qwen-MT models only translate. They sit behind the same chat endpoint as the other
 * Qwen models, but refuse a system message and take the languages from a request field
 * (https://help.aliyun.com/zh/model-studio/qwen-mt-api). A custom OpenAI-compatible provider can
 * point at that endpoint too.
 */
export function isQwenMtProviderConfig(config: ProviderConfig): config is QwenMtProviderConfig {
  return (
    (config.provider === "alibaba" || config.provider === "openai-compatible") &&
    QWEN_MT_MODEL_RE.test(resolveModelId(config.model) ?? "")
  )
}

/**
 * Whether the provider follows a prompt. One that does not is used as Google and Microsoft are:
 * it translates one text per request, and serves no feature that needs a prompt.
 */
export function isPromptableProviderConfig(config: ProviderConfig): config is LLMProviderConfig {
  return isLLMProviderConfig(config) && !isQwenMtProviderConfig(config)
}
