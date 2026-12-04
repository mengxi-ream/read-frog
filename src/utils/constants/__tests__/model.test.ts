import { describe, expect, it } from "vitest"
import {
  getProviderOptions,
  getProviderOptionsWithOverride,
  getRecommendedProviderOptionsMatch,
} from "../../providers/options"
import { LLM_PROVIDER_MODELS } from "../models"

describe("getProviderOptions", () => {
  describe("model pattern matching", () => {
    it("should return options for gemini models", () => {
      const options = getProviderOptions("gemini-2.5-pro", "google")
      expect(options.google).toBeDefined()
      expect(options.google?.thinkingConfig).toMatchObject({
        thinkingBudget: 0,
        includeThoughts: false,
      })

      const mixedCaseOptions = getProviderOptions("Gemini-2.5-Pro", "google")
      expect(mixedCaseOptions.google?.thinkingConfig).toMatchObject({
        thinkingBudget: 0,
        includeThoughts: false,
      })
    })

    it("should handle thinking models correctly", () => {
      const thinkingOptions = getProviderOptions("gemini-2.5-pro", "google")
      expect(thinkingOptions.google?.thinkingConfig).toMatchObject({ thinkingBudget: 0 })

      const nonThinkingOptions = getProviderOptions("gemini-2.5-flash", "google")
      expect(nonThinkingOptions.google?.thinkingConfig).toMatchObject({ thinkingBudget: 0 })

      const thinkingLevelFlashOptions = getProviderOptions("gemini-3-flash-preview", "google")
      expect(thinkingLevelFlashOptions.google?.thinkingConfig).toMatchObject({
        thinkingLevel: "minimal",
        includeThoughts: false,
      })

      const thinkingLevelProOptions = getProviderOptions("gemini-3-pro-preview", "google")
      expect(thinkingLevelProOptions.google?.thinkingConfig).toMatchObject({
        thinkingLevel: "low",
        includeThoughts: false,
      })

      const thinkingLevel31ProOptions = getProviderOptions("gemini-3.1-pro-preview", "google")
      expect(thinkingLevel31ProOptions.google?.thinkingConfig).toMatchObject({
        thinkingLevel: "low",
        includeThoughts: false,
      })

      const thinkingLevel31FlashLiteOptions = getProviderOptions(
        "gemini-3.1-flash-lite-preview",
        "google",
      )
      expect(thinkingLevel31FlashLiteOptions.google?.thinkingConfig).toMatchObject({
        thinkingLevel: "minimal",
        includeThoughts: false,
      })

      const thinkingLevel35FlashOptions = getProviderOptions("gemini-3.5-flash", "google")
      expect(thinkingLevel35FlashOptions.google?.thinkingConfig).toMatchObject({
        thinkingLevel: "minimal",
        includeThoughts: false,
      })

      const thinkingLevel35FlashLiteOptions = getProviderOptions("gemini-3.5-flash-lite", "google")
      expect(thinkingLevel35FlashLiteOptions.google?.thinkingConfig).toMatchObject({
        thinkingLevel: "minimal",
        includeThoughts: false,
      })

      const thinkingLevel36FlashOptions = getProviderOptions("gemini-3.6-flash", "google")
      expect(thinkingLevel36FlashOptions.google?.thinkingConfig).toMatchObject({
        thinkingLevel: "minimal",
        includeThoughts: false,
      })

      const thinkingLevelFlashLatestOptions = getProviderOptions("gemini-flash-latest", "google")
      expect(thinkingLevelFlashLatestOptions.google?.thinkingConfig).toMatchObject({
        thinkingLevel: "low",
        includeThoughts: false,
      })

      const thinkingLevelFlashLiteLatestOptions = getProviderOptions(
        "gemini-flash-lite-latest",
        "google",
      )
      expect(thinkingLevelFlashLiteLatestOptions.google?.thinkingConfig).toMatchObject({
        thinkingLevel: "minimal",
        includeThoughts: false,
      })

      const thinkingLevelProLatestOptions = getProviderOptions("gemini-pro-latest", "google")
      expect(thinkingLevelProLatestOptions.google?.thinkingConfig).toMatchObject({
        thinkingLevel: "low",
        includeThoughts: false,
      })
    })

    it("should return options for claude models", () => {
      const options = getProviderOptions("claude-3-5-sonnet", "anthropic")
      expect(options.anthropic).toBeDefined()
      expect(options.anthropic?.thinking).toEqual({ type: "disabled" })

      const mixedCaseOptions = getProviderOptions("Claude-3-5-Sonnet", "anthropic")
      expect(mixedCaseOptions.anthropic?.thinking).toEqual({ type: "disabled" })
    })

    it("should return options for OpenAI o1/o3/o4 reasoning models", () => {
      const o1Options = getProviderOptions("o1-preview", "openai")
      expect(o1Options.openai?.reasoningEffort).toBe("minimal")

      const o3Options = getProviderOptions("o3-mini", "openai")
      expect(o3Options.openai?.reasoningEffort).toBe("minimal")

      const o4MiniOptions = getProviderOptions("o4-mini", "openai")
      expect(o4MiniOptions.openai?.reasoningEffort).toBe("minimal")

      const mixedCaseO4MiniOptions = getProviderOptions("O4-Mini", "openai")
      expect(mixedCaseO4MiniOptions.openai?.reasoningEffort).toBe("minimal")
    })

    it("should expose the supported OpenAI GPT-5.5 and GPT-5.4 model ids", () => {
      expect(LLM_PROVIDER_MODELS.openai).toEqual(
        expect.arrayContaining([
          "gpt-5.5",
          "gpt-5.4-pro",
          "gpt-5.4",
          "gpt-5.4-mini",
          "gpt-5.4-nano",
        ]),
      )
    })

    it("should expose Azure shortcut deployment names for GPT, DeepSeek, and Grok", () => {
      expect(LLM_PROVIDER_MODELS.azure).toEqual(
        expect.arrayContaining([
          "gpt-5.4-mini",
          "gpt-5.4",
          "DeepSeek-V4-Flash",
          "DeepSeek-V4-Pro",
          "grok-4.3",
          "grok-4-20-non-reasoning",
          "grok-4-20-reasoning",
        ]),
      )
    })

    it("should expose the current xAI Grok chat model ids", () => {
      expect(LLM_PROVIDER_MODELS.xai).toEqual([
        "grok-4.3",
        "grok-4.7",
        "grok-4.6",
        "grok-4.5",
        "grok-4.20-non-reasoning",
        "grok-4.20-reasoning",
        "grok-4.20-0309-non-reasoning",
        "grok-4.20-0309-reasoning",
      ])
    })

    it("should prioritize the Jalapeno Cloud GLM models", () => {
      expect(LLM_PROVIDER_MODELS.jalapenocloud.slice(0, 3)).toEqual([
        "GLM-5.3",
        "GLM-5.3-Flash",
        "GLM-5.1",
      ])
    })

    it("should not list the retired, delisted or superseded models", () => {
      for (const model of ["GLM-5.2", "Hy3", "Qwen3-Next-80B-A3B-Instruct"]) {
        expect(LLM_PROVIDER_MODELS.jalapenocloud).not.toContain(model)
      }
      for (const model of ["deepseek-chat", "deepseek-reasoner"]) {
        expect(LLM_PROVIDER_MODELS.deepseek).not.toContain(model)
      }
    })

    it("should expose current Ollama recommended model ids", () => {
      expect(LLM_PROVIDER_MODELS.ollama).toEqual([
        "gemma4:e2b",
        "gemma4:e4b",
        "gemma3:4b",
        "llama3.2:3b",
      ])
    })

    it("should expose the supported Anthropic Fable model ids", () => {
      expect(LLM_PROVIDER_MODELS.anthropic).toContain("claude-fable-5")
      expect(LLM_PROVIDER_MODELS.bedrock).toContain("us.anthropic.claude-fable-5")
    })

    it("should expose the live Cohere Command model ids and none of the retired ones", () => {
      expect(LLM_PROVIDER_MODELS.cohere).toEqual([
        "command-a-plus-05-2026",
        "command-a-03-2025",
        "command-a-reasoning-08-2025",
        "command-a-vision-07-2025",
        "command-a-translate-08-2025",
        "command-r-plus-08-2024",
        "command-r-08-2024",
        "command-r7b-12-2024",
      ])
    })

    it("should return the documented floor for GPT-5 model-specific reasoning", () => {
      const gpt55Options = getProviderOptions("gpt-5.5", "openai")
      expect(gpt55Options.openai?.reasoningEffort).toBe("none")

      const gpt54ProOptions = getProviderOptions("gpt-5.4-pro", "openai")
      expect(gpt54ProOptions.openai?.reasoningEffort).toBe("medium")

      const mixedCaseGpt54ProOptions = getProviderOptions("GPT-5.4-Pro", "openai")
      expect(mixedCaseGpt54ProOptions.openai?.reasoningEffort).toBe("medium")

      const gpt52ProOptions = getProviderOptions("gpt-5.2-pro", "openai")
      expect(gpt52ProOptions.openai?.reasoningEffort).toBe("medium")

      const gpt5ProOptions = getProviderOptions("gpt-5-pro", "openai")
      expect(gpt5ProOptions.openai?.reasoningEffort).toBe("high")

      const gpt54Options = getProviderOptions("gpt-5.4", "openai")
      expect(gpt54Options.openai?.reasoningEffort).toBe("none")

      const gpt54MiniOptions = getProviderOptions("gpt-5.4-mini", "openai")
      expect(gpt54MiniOptions.openai?.reasoningEffort).toBe("none")

      const gpt54NanoOptions = getProviderOptions("gpt-5.4-nano", "openai")
      expect(gpt54NanoOptions.openai?.reasoningEffort).toBe("none")

      const gpt52Options = getProviderOptions("gpt-5.2", "openai")
      expect(gpt52Options.openai?.reasoningEffort).toBe("none")

      const gpt51Options = getProviderOptions("gpt-5.1", "openai")
      expect(gpt51Options.openai?.reasoningEffort).toBe("none")

      const gpt51CodexOptions = getProviderOptions("gpt-5.1-codex", "openai")
      expect(gpt51CodexOptions.openai?.reasoningEffort).toBe("none")

      const gpt51CodexMiniOptions = getProviderOptions("gpt-5.1-codex-mini", "openai")
      expect(gpt51CodexMiniOptions.openai?.reasoningEffort).toBe("none")
    })

    it("should return minimal for legacy GPT-5 models", () => {
      const gpt5Options = getProviderOptions("gpt-5", "openai")
      expect(gpt5Options.openai?.reasoningEffort).toBe("minimal")

      const gpt5MiniOptions = getProviderOptions("gpt-5-mini", "openai")
      expect(gpt5MiniOptions.openai?.reasoningEffort).toBe("minimal")

      const gpt5NanoOptions = getProviderOptions("gpt-5-nano", "openai")
      expect(gpt5NanoOptions.openai?.reasoningEffort).toBe("minimal")

      const gpt5CodexOptions = getProviderOptions("gpt-5-codex", "openai")
      expect(gpt5CodexOptions.openai?.reasoningEffort).toBe("minimal")
    })

    it("should omit recommendations for GPT-5 chat-latest models", () => {
      expect(getProviderOptions("gpt-5-chat-latest", "openai")).toEqual({})
      expect(getProviderOptions("gpt-5.1-chat-latest", "openai")).toEqual({})
      expect(getProviderOptions("gpt-5.2-chat-latest", "openai")).toEqual({})
      expect(getProviderOptions("gpt-5.3-chat-latest", "openai")).toEqual({})
    })

    it("should return low/disabled defaults for more mainstream reasoning providers", () => {
      const grokOptions = getProviderOptions("grok-4.3", "xai")
      expect(grokOptions.xai?.reasoningEffort).toBe("none")

      const mixedCaseGrokOptions = getProviderOptions("Grok-4.3", "xai")
      expect(mixedCaseGrokOptions.xai?.reasoningEffort).toBe("none")

      const datedGrokReasoningOptions = getProviderOptions("grok-4.20-0309-reasoning", "xai")
      expect(datedGrokReasoningOptions.xai?.reasoningEffort).toBe("low")

      expect(getProviderOptions("grok-4.20-0309-non-reasoning", "xai")).toEqual({})
      expect(getProviderOptions("grok-4.20-reasoning", "xai")).toEqual({})
      expect(getProviderOptions("grok-4-fast-reasoning", "xai")).toEqual({})

      const deepseekReasonerOptions = getProviderOptions("deepseek-reasoner", "deepseek")
      expect(deepseekReasonerOptions.deepseek?.thinking).toEqual({ type: "disabled" })

      const deepseekV4FlashOptions = getProviderOptions("deepseek-v4-flash", "deepseek")
      expect(deepseekV4FlashOptions.deepseek?.thinking).toEqual({ type: "disabled" })

      const mixedCaseDeepseekV4FlashOptions = getProviderOptions("DeepSeek-V4-Flash", "deepseek")
      expect(mixedCaseDeepseekV4FlashOptions.deepseek?.thinking).toEqual({ type: "disabled" })

      const deepseekV4ProOptions = getProviderOptions("deepseek-v4-pro", "deepseek")
      expect(deepseekV4ProOptions.deepseek?.thinking).toEqual({ type: "disabled" })

      const prefixedDeepseekV4Options = getProviderOptions(
        "deepseek-ai/deepseek-v4-flash",
        "atlascloud",
      )
      expect(prefixedDeepseekV4Options.atlascloud?.thinking).toEqual({ type: "disabled" })

      const cohereReasoningOptions = getProviderOptions("command-a-reasoning-08-2025", "cohere")
      expect(cohereReasoningOptions.cohere?.thinking).toEqual({ type: "disabled" })

      const mixedCaseCohereReasoningOptions = getProviderOptions(
        "Command-A-Reasoning-08-2025",
        "cohere",
      )
      expect(mixedCaseCohereReasoningOptions.cohere?.thinking).toEqual({ type: "disabled" })

      const moonshotOptions = getProviderOptions("kimi-k2.5", "moonshotai")
      expect(moonshotOptions.moonshotai?.thinking).toEqual({ type: "disabled" })
      expect(moonshotOptions.moonshotai?.reasoningHistory).toBe("disabled")

      const fireworksOptions = getProviderOptions(
        "accounts/fireworks/models/kimi-k2p5",
        "fireworks",
      )
      expect(fireworksOptions.fireworks?.thinking).toEqual({ type: "disabled" })
      expect(fireworksOptions.fireworks?.reasoningHistory).toBe("disabled")

      const alibabaOptions = getProviderOptions("qwen3-max", "alibaba")
      expect(alibabaOptions.alibaba?.enableThinking).toBe(false)
    })

    it("should apply broader Kimi defaults for non-instruct Moonshot and Fireworks variants", () => {
      const moonshotTurboOptions = getProviderOptions("kimi-k2-turbo", "moonshotai")
      expect(moonshotTurboOptions.moonshotai?.thinking).toEqual({ type: "disabled" })
      expect(moonshotTurboOptions.moonshotai?.reasoningHistory).toBe("disabled")

      const moonshotInstructOptions = getProviderOptions("kimi-k2-instruct-0905", "moonshotai")
      expect(moonshotInstructOptions).toEqual({})

      const fireworksThinkingOptions = getProviderOptions(
        "accounts/fireworks/models/kimi-k2-thinking",
        "fireworks",
      )
      expect(fireworksThinkingOptions.fireworks?.thinking).toEqual({ type: "disabled" })
      expect(fireworksThinkingOptions.fireworks?.reasoningHistory).toBe("disabled")

      const fireworksInstructOptions = getProviderOptions(
        "accounts/fireworks/models/kimi-k2-instruct",
        "fireworks",
      )
      expect(fireworksInstructOptions.fireworks?.thinking).toEqual({ type: "disabled" })
      expect(fireworksInstructOptions.fireworks?.reasoningHistory).toBe("disabled")
    })

    it("should apply broader Alibaba defaults to Qwen variants", () => {
      const flashOptions = getProviderOptions("qwen3.5-flash", "alibaba")
      expect(flashOptions.alibaba?.enableThinking).toBe(false)

      const plusOptions = getProviderOptions("qwen3.5-plus", "alibaba")
      expect(plusOptions.alibaba?.enableThinking).toBe(false)

      const maxOptions = getProviderOptions("qwen-max-latest", "alibaba")
      expect(maxOptions.alibaba?.enableThinking).toBe(false)

      const vlOptions = getProviderOptions("qwen2.5-vl-72b-instruct", "alibaba")
      expect(vlOptions.alibaba?.enableThinking).toBe(false)

      const dashOptions = getProviderOptions("qwen3-coder-plus", "alibaba")
      expect(dashOptions.alibaba?.enableThinking).toBe(false)
    })

    it("should keep explicit Alibaba thinking-only Qwen variants untouched", () => {
      const options = getProviderOptions("qwen3-thinking-2507", "alibaba")
      expect(options).toEqual({})
    })

    it("should not apply Alibaba Qwen defaults to Cerebras qwen-3 model ids", () => {
      expect(getProviderOptions("qwen-3-235b-a22b-instruct-2507", "cerebras")).toEqual({})
      expect(getProviderOptions("qwen-3-32b", "cerebras")).toEqual({})
    })

    it("should return low/default-compatible reasoning settings for gpt-oss models", () => {
      expect(LLM_PROVIDER_MODELS.bedrock).toEqual(
        expect.arrayContaining(["openai.gpt-oss-20b", "openai.gpt-oss-120b"]),
      )

      const groqOptions = getProviderOptions("openai/gpt-oss-120b", "groq")
      expect(groqOptions.groq?.reasoningEffort).toBe("low")

      const cerebrasOptions = getProviderOptions("gpt-oss-120b", "cerebras")
      expect(cerebrasOptions.cerebras?.reasoningEffort).toBe("low")
    })

    it("should apply Volcengine Doubao Seed thinking defaults with optional version suffixes", () => {
      const twoLiteVersionedOptions = getProviderOptions(
        "doubao-seed-2-0-lite-260428",
        "volcengine",
      )
      expect(twoLiteVersionedOptions.volcengine?.thinking).toEqual({ type: "disabled" })

      const oneFlashVersionedOptions = getProviderOptions(
        "doubao-seed-1-6-flash-250828",
        "volcengine",
      )
      expect(oneFlashVersionedOptions.volcengine?.thinking).toEqual({ type: "disabled" })

      const codePreviewVersionedOptions = getProviderOptions(
        "doubao-seed-code-preview-251028",
        "volcengine",
      )
      expect(codePreviewVersionedOptions.volcengine?.thinking).toEqual({ type: "disabled" })

      const twoLiteOptions = getProviderOptions("doubao-seed-2-0-lite", "volcengine")
      expect(twoLiteOptions.volcengine?.thinking).toEqual({ type: "disabled" })

      const oneSixOptions = getProviderOptions("doubao-seed-1-6", "volcengine")
      expect(oneSixOptions.volcengine?.thinking).toEqual({ type: "disabled" })

      const prefixedOptions = getProviderOptions("volcengine/doubao-seed-1-8", "openai-compatible")
      expect(prefixedOptions["openai-compatible"]?.thinking).toEqual({ type: "disabled" })

      const atlasTwoLiteOptions = getProviderOptions(
        "bytedance/doubao-seed-2.0-lite-260428",
        "atlascloud",
      )
      expect(atlasTwoLiteOptions.atlascloud?.thinking).toEqual({ type: "disabled" })
    })

    it("should not apply Doubao Seed thinking defaults to unrelated Doubao models", () => {
      expect(getProviderOptions("doubao-seedance-2-0-pro", "volcengine")).toEqual({})
      expect(getProviderOptions("doubao-seed-1-6-thinking-250715", "volcengine")).toEqual({})
    })

    it("should apply reasoning effort defaults to provider-prefixed Qwen3 model ids", () => {
      const groqOptions = getProviderOptions("qwen/qwen3-32b", "groq")
      expect(groqOptions.groq?.reasoningEffort).toBe("none")

      const qwen36Options = getProviderOptions("qwen/qwen3.6-27b", "atlascloud")
      expect(qwen36Options.atlascloud?.reasoningEffort).toBe("none")

      const nextOptions = getProviderOptions("Qwen/Qwen3-Next-80B-A3B-Instruct", "siliconflow")
      expect(nextOptions.siliconflow?.reasoningEffort).toBe("none")
    })

    it("should apply broadened Qwen defaults to non-Qwen3 provider-prefixed model ids", () => {
      const deepinfraOptions = getProviderOptions("Qwen/Qwen2.5-72B-Instruct", "deepinfra")
      expect(deepinfraOptions.deepinfra?.enableThinking).toBe(false)
    })

    it("should keep provider-prefixed Kimi instruct model ids untouched", () => {
      const huggingfaceOptions = getProviderOptions("moonshotai/Kimi-K2-Instruct", "huggingface")
      expect(huggingfaceOptions).toEqual({})

      const atlasOptions = getProviderOptions("moonshotai/Kimi-K2-Instruct", "atlascloud")
      expect(atlasOptions).toEqual({})
    })

    it("should return empty object for non-matching models", () => {
      const options = getProviderOptions("some-random-model", "openai")
      expect(options).toEqual({})
    })
  })

  describe("models added in the 2026-11 catalog refresh", () => {
    it("should give Gemini 4 a thinking level, never the thinkingBudget it rejects", () => {
      const options = getProviderOptions("gemini-4-argon", "google")
      expect(options.google?.thinkingConfig).toEqual({
        thinkingLevel: "low",
        includeThoughts: false,
      })
    })

    it("should use the lowest reasoning effort each GPT-6.1 model accepts", () => {
      expect(getProviderOptions("gpt-6.1-sol", "openai").openai?.reasoningEffort).toBe("low")
      expect(getProviderOptions("gpt-6.1-terra", "openai").openai?.reasoningEffort).toBe("none")
    })

    it("should use low reasoning effort for Grok 4.7, which cannot disable reasoning", () => {
      expect(getProviderOptions("grok-4.7", "xai").xai?.reasoningEffort).toBe("low")
    })

    it("should use low reasoning effort for Kimi K3.1 Pro and its highspeed variant", () => {
      for (const model of ["kimi-k3.1-pro", "kimi-k3.1-pro-highspeed"]) {
        expect(getProviderOptions(model, "moonshotai")).toEqual({
          moonshotai: { reasoningEffort: "low" },
        })
      }
    })

    it("should disable thinking for the deepseek-flash alias", () => {
      expect(getProviderOptions("deepseek-flash", "deepseek").deepseek?.thinking).toEqual({
        type: "disabled",
      })
    })

    it("should never send thinking: disabled to MiniMax-M3.1-Flash, which errors on it", () => {
      expect(getProviderOptions("MiniMax-M3.1-Flash", "minimax")).toEqual({})
    })
  })

  describe("models added in the 2026-11-21 catalog refresh", () => {
    it("should use low reasoning effort for GPT-6.2, which cannot turn reasoning off", () => {
      for (const model of ["gpt-6.2-sol", "gpt-6.2-astra", "openai/gpt-6.2-sol"]) {
        expect(getProviderOptions(model, "openai").openai?.reasoningEffort).toBe("low")
      }
    })

    it("should lower the effort of Claude Fable 5.2, which rejects thinking: disabled", () => {
      expect(getProviderOptions("claude-fable-5-2", "anthropic")).toEqual({
        anthropic: { effort: "low" },
      })
    })

    it("should give the new Gemini 4 models a thinking level", () => {
      for (const model of ["gemini-4-carbon", "gemini-4-hydrogen", "gemini-4-neon"]) {
        expect(getProviderOptions(model, "google").google?.thinkingConfig).toEqual({
          thinkingLevel: "low",
          includeThoughts: false,
        })
      }
    })

    it("should list the new models after each provider's default", () => {
      expect(LLM_PROVIDER_MODELS.openai.slice(0, 3)).toEqual([
        "gpt-6-luna",
        "gpt-6.2-sol",
        "gpt-6.2-astra",
      ])
      expect(LLM_PROVIDER_MODELS.google.slice(0, 4)).toEqual([
        "gemini-3.5-flash-lite",
        "gemini-4-neon",
        "gemini-4-hydrogen",
        "gemini-4-carbon",
      ])
      expect(LLM_PROVIDER_MODELS.anthropic).toContain("claude-fable-5-2")
      expect(LLM_PROVIDER_MODELS.bedrock).toEqual(
        expect.arrayContaining(["us.anthropic.claude-fable-5-2", "us.amazon.nova-2-lite-v1:0"]),
      )
      expect(LLM_PROVIDER_MODELS.mistral.slice(0, 3)).toEqual([
        "mistral-small-latest",
        "zai-glm-5-3",
        "zai-glm-5-3-flash",
      ])
    })

    it("should disable thinking for DeepSeek point releases and dated snapshots", () => {
      const hosted: Array<[model: string, provider: string]> = [
        ["deepseek-ai/deepseek-v4.1-flash", "atlascloud"],
        ["deepseek-ai/deepseek-v4.1-flash-1017", "atlascloud"],
        ["deepseek-ai/DeepSeek-V4.1-Flash", "deepinfra"],
        ["deepseek-ai/DeepSeek-V4.1-Flash-1017", "huggingface"],
        ["deepseek/deepseek-v4.1-flash", "openrouter"],
        ["deepseek/deepseek-v4.1-flash-1017", "openrouter"],
        ["deepseek-v4.1-flash", "alibaba"],
        ["deepseek-v4.1-flash-1017", "alibaba"],
        ["DeepSeek-V4.1-Flash-1017", "jalapenocloud"],
        ["DeepSeek-V4-Flash-0731", "jalapenocloud"],
        ["deepseek-ai/DeepSeek-V4-Pro-0813", "deepinfra"],
      ]
      for (const [model, provider] of hosted) {
        expect(getProviderOptions(model, provider)).toEqual({
          [provider]: { thinking: { type: "disabled" } },
        })
      }
      // Other DeepSeek-named models keep falling through to their own rules (or none).
      expect(getProviderOptions("deepseek-v4-flash-vision-exp", "deepseek")).toEqual({})
      expect(getProviderOptions("deepseek-v4.1-flash-preview", "deepseek")).toEqual({})
    })

    it("should list DeepSeek V4.1 Flash on the hosts that serve it", () => {
      expect(LLM_PROVIDER_MODELS.deepseek).toEqual(["deepseek-flash", "deepseek-v4-pro"])
      expect(LLM_PROVIDER_MODELS.atlascloud.slice(0, 3)).toEqual([
        "deepseek-ai/deepseek-v4-flash",
        "deepseek-ai/deepseek-v4.1-flash",
        "deepseek-ai/deepseek-v4.1-flash-1017",
      ])
      for (const provider of ["deepinfra", "huggingface", "togetherai"] as const) {
        expect(LLM_PROVIDER_MODELS[provider]).toEqual(
          expect.arrayContaining([
            "deepseek-ai/DeepSeek-V4.1-Flash",
            "deepseek-ai/DeepSeek-V4.1-Flash-1017",
          ]),
        )
      }
      expect(LLM_PROVIDER_MODELS.openrouter).toEqual(
        expect.arrayContaining([
          "deepseek/deepseek-v4.1-flash",
          "deepseek/deepseek-v4.1-flash-1017",
        ]),
      )
      expect(LLM_PROVIDER_MODELS.alibaba).toEqual(
        expect.arrayContaining(["deepseek-v4.1-flash", "deepseek-v4.1-flash-1017"]),
      )
    })

    it("should list Qwen3.7 Max on Alibaba and turn its thinking off", () => {
      expect(LLM_PROVIDER_MODELS.alibaba).toContain("qwen3.7-max")
      expect(getProviderOptions("qwen3.7-max", "alibaba").alibaba?.enableThinking).toBe(false)
    })

    it("should list Qwen4 Max right after Alibaba's default and turn its thinking off", () => {
      // Qwen4 Max is a hybrid model that thinks unless enable_thinking is false.
      expect(LLM_PROVIDER_MODELS.alibaba.slice(0, 2)).toEqual(["qwen3.8-flash", "qwen4-max"])
      expect(getProviderOptions("qwen4-max", "alibaba")).toEqual({
        alibaba: { enableThinking: false },
      })
    })

    it("should only list the chat models Together AI still serves", () => {
      expect(LLM_PROVIDER_MODELS.togetherai).toEqual([
        "Qwen/Qwen3.5-9B",
        "deepseek-ai/DeepSeek-V4.1-Flash",
        "deepseek-ai/DeepSeek-V4.1-Flash-1017",
        "zai-org/GLM-5.3-Flash",
        "moonshotai/Kimi-K3",
        "MiniMaxAI/MiniMax-M3.1-Flash",
        "zai-org/GLM-5.2",
        "Qwen/Qwen3.7-Max",
      ])
      for (const model of [
        "deepseek-ai/DeepSeek-V4.1-Flash",
        "deepseek-ai/DeepSeek-V4.1-Flash-1017",
      ]) {
        expect(getProviderOptions(model, "togetherai")).toEqual({
          togetherai: { thinking: { type: "disabled" } },
        })
      }
    })

    it("should only list the models GroqCloud, Cerebras and Kimi still serve", () => {
      expect(LLM_PROVIDER_MODELS.groq).toEqual([
        "openai/gpt-oss-20b",
        "openai/gpt-oss-120b",
        "qwen/qwen3.8-27b",
      ])
      expect(LLM_PROVIDER_MODELS.cerebras).toEqual(["gpt-oss-120b"])
      expect(LLM_PROVIDER_MODELS.moonshotai).toEqual([
        "kimi-k3",
        "kimi-k3.1-pro",
        "kimi-k3.1-pro-highspeed",
        "kimi-k2.6",
      ])
    })

    it("should not list the models v128-to-v129 moves off", () => {
      const removed: Partial<Record<keyof typeof LLM_PROVIDER_MODELS, string[]>> = {
        openai: [
          "gpt-4.1-nano",
          "gpt-5-chat-latest",
          "gpt-5.1-chat-latest",
          "gpt-5.2-chat-latest",
          "gpt-5.3-chat-latest",
          "gpt-5-codex",
          "gpt-5.1-codex",
          "gpt-5.1-codex-mini",
        ],
        anthropic: ["claude-opus-4-0", "claude-opus-4-1", "claude-sonnet-4-0", "claude-sonnet-4-5"],
        google: [
          "gemini-3-pro-preview",
          "gemini-3.1-flash-lite-preview",
          "gemini-2.0-flash",
          "gemini-3.1-flash-image-preview",
          "gemini-3-pro-image-preview",
        ],
        mistral: [
          "zai-glm-5-2",
          "mistral-medium-2505",
          "mistral-medium-2508",
          "magistral-medium-2506",
          "magistral-medium-2507",
          "magistral-small-2506",
          "magistral-small-2507",
          "pixtral-large-latest",
          "pixtral-12b-2409",
          "open-mistral-7b",
          "open-mixtral-8x7b",
          "open-mixtral-8x22b",
        ],
      }

      for (const [provider, models] of Object.entries(removed)) {
        const listed: readonly string[] = LLM_PROVIDER_MODELS[provider as keyof typeof removed]
        for (const model of models) {
          expect(listed).not.toContain(model)
        }
      }
    })

    it("should not list the models v137-to-v138 moves off", () => {
      const removed: Partial<Record<keyof typeof LLM_PROVIDER_MODELS, string[]>> = {
        openai: ["gpt-5", "gpt-5-mini", "gpt-5-nano", "gpt-5-pro"],
        google: ["gemini-4-argon", "gemini-2.5-pro", "gemini-2.5-flash"],
        deepseek: ["deepseek-v4-flash"],
        alibaba: [
          "qwen3-max",
          "qwen-turbo",
          "qwq-plus",
          "qwen3-coder-plus",
          "deepseek-v4-flash",
          "deepseek-v3.2",
          "deepseek-v3.1",
          "deepseek-v3",
          "deepseek-r1",
        ],
        bedrock: [
          "anthropic.claude-sonnet-4-20250514-v1:0",
          "us.anthropic.claude-sonnet-4-20250514-v1:0",
          "anthropic.claude-3-haiku-20240307-v1:0",
          "us.anthropic.claude-3-haiku-20240307-v1:0",
          "meta.llama3-1-405b-instruct-v1:0",
          "meta.llama3-2-1b-instruct-v1:0",
          "meta.llama3-2-3b-instruct-v1:0",
          "meta.llama3-2-11b-instruct-v1:0",
          "meta.llama3-2-90b-instruct-v1:0",
          "us.meta.llama3-2-1b-instruct-v1:0",
          "us.meta.llama3-2-3b-instruct-v1:0",
          "us.meta.llama3-2-11b-instruct-v1:0",
          "us.meta.llama3-2-90b-instruct-v1:0",
          "cohere.command-r-v1:0",
          "cohere.command-r-plus-v1:0",
        ],
        togetherai: [
          "openai/gpt-oss-120b",
          "openai/gpt-oss-20b",
          "moonshotai/Kimi-K2.6",
          "zai-org/GLM-5.1",
          "deepseek-ai/DeepSeek-V4-Pro",
          "deepseek-ai/DeepSeek-V3",
          "MiniMaxAI/MiniMax-M2.7",
          "Qwen/Qwen3.5-397B-A17B",
          "Qwen/Qwen2.5-72B-Instruct-Turbo",
          "meta-llama/Llama-3.3-70B-Instruct-Turbo",
          "meta-llama/Meta-Llama-3.3-70B-Instruct-Turbo",
          "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo",
          "mistralai/Mixtral-8x22B-Instruct-v0.1",
          "mistralai/Mistral-7B-Instruct-v0.3",
          "databricks/dbrx-instruct",
          "google/gemma-2b-it",
        ],
      }

      for (const [provider, models] of Object.entries(removed)) {
        const listed: readonly string[] = LLM_PROVIDER_MODELS[provider as keyof typeof removed]
        for (const model of models) {
          expect(listed).not.toContain(model)
        }
      }
    })
  })

  describe("glm model pattern matching", () => {
    it("should match GLM-* models (case-insensitive)", () => {
      const uppercase = getProviderOptions("GLM-4-Plus", "openai-compatible")
      expect(uppercase["openai-compatible"]!.thinking).toEqual({ type: "disabled" })

      const lowercase = getProviderOptions("glm-4-flash", "openai-compatible")
      expect(lowercase["openai-compatible"]!.thinking).toEqual({ type: "disabled" })

      const mixed = getProviderOptions("GlM-3-Turbo", "tensdaq")
      expect(mixed.tensdaq?.thinking).toEqual({ type: "disabled" })

      const prefixed = getProviderOptions("zai-org/glm-4.7", "atlascloud")
      expect(prefixed.atlascloud?.thinking).toEqual({ type: "disabled" })
    })

    it("should only match models starting with GLM-", () => {
      const middle = getProviderOptions("my-glm-model", "openai-compatible")
      expect(middle.openaiCompatible).toBeUndefined()

      const end = getProviderOptions("model-GLM", "openai-compatible")
      expect(end.openaiCompatible).toBeUndefined()
    })
  })

  describe("user provider option overrides", () => {
    it("should treat an explicit empty object as a user override", () => {
      const options = getProviderOptionsWithOverride("qwen3-max", "alibaba", {})
      expect(options).toEqual({ alibaba: {} })
    })

    it("should fall back to recommendations when user options are undefined", () => {
      const options = getProviderOptionsWithOverride("qwen3-max", "alibaba")
      expect(options).toEqual({ alibaba: { enableThinking: false } })
    })

    it("should use user options as-is without merging matched defaults", () => {
      const options = getProviderOptionsWithOverride("qwen3-max", "alibaba", { foo: "bar" })
      expect(options).toEqual({ alibaba: { foo: "bar" } })
    })

    it("should skip reasoning-only recommendations when top-level reasoning is explicit", () => {
      const options = getProviderOptionsWithOverride("gpt-5-mini", "openai", undefined, "minimal")
      expect(options).toBeUndefined()
    })

    it("should preserve explicit user provider options when top-level reasoning is explicit", () => {
      const options = getProviderOptionsWithOverride(
        "gpt-5-mini",
        "openai",
        { reasoningEffort: "high" },
        "minimal",
      )
      expect(options).toEqual({ openai: { reasoningEffort: "high" } })
    })

    it("should normalize common OpenAI-compatible snake_case aliases", () => {
      const options = getProviderOptionsWithOverride("glm-4-flash", "openai-compatible", {
        reasoning_effort: "minimal",
        verbosity: "low",
        foo: "bar",
      })

      expect(options).toEqual({
        "openai-compatible": {
          reasoningEffort: "minimal",
          textVerbosity: "low",
          foo: "bar",
        },
      })
    })

    it("should prefer canonical OpenAI-compatible keys when both forms are present", () => {
      const options = getProviderOptionsWithOverride("glm-4-flash", "volcengine", {
        reasoning_effort: "high",
        reasoningEffort: "minimal",
        verbosity: "high",
        textVerbosity: "low",
      })

      expect(options).toEqual({
        volcengine: {
          reasoningEffort: "minimal",
          textVerbosity: "low",
        },
      })
    })

    it("should preserve Open Responses option names exactly as entered", () => {
      const options = getProviderOptionsWithOverride("gpt-5-mini", "open-responses", {
        reasoning_effort: "minimal",
        verbosity: "low",
      })

      expect(options).toEqual({
        "open-responses": {
          reasoning_effort: "minimal",
          verbosity: "low",
        },
      })
    })

    it("should continue recommending provider options for Open Responses", () => {
      const options = getProviderOptionsWithOverride("qwen3-max", "open-responses")

      expect(options).toEqual({
        "open-responses": { enableThinking: false },
      })
    })
  })

  describe("recommendation metadata", () => {
    it("should expose the matched rule index for UI suggestion state", () => {
      const gpt5Match = getRecommendedProviderOptionsMatch("gpt-5-mini")
      const gpt51Match = getRecommendedProviderOptionsMatch("gpt-5.1")

      expect(gpt5Match?.matchIndex).toBeTypeOf("number")
      expect(gpt51Match?.matchIndex).toBeTypeOf("number")
      expect(gpt5Match?.matchIndex).not.toBe(gpt51Match?.matchIndex)
    })

    it("should return undefined for models without recommendations", () => {
      expect(getRecommendedProviderOptionsMatch("plain-model")).toBeUndefined()
    })

    it("should expose recommendation matches for newly covered defaults", () => {
      expect(getRecommendedProviderOptionsMatch("kimi-k2-turbo")?.options).toEqual({
        thinking: { type: "disabled" },
        reasoningHistory: "disabled",
      })

      expect(getRecommendedProviderOptionsMatch("qwen3.5-flash")?.options).toEqual({
        enableThinking: false,
      })

      expect(getRecommendedProviderOptionsMatch("DeepSeek-V4-Flash")?.options).toEqual({
        thinking: { type: "disabled" },
      })

      expect(getRecommendedProviderOptionsMatch("GPT-5.4-Pro")?.options).toEqual({
        reasoningEffort: "medium",
      })
    })
  })
})
