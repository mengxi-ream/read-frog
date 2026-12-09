import type { JSONValue } from "ai"

// Reviewed against provider catalogs, provider deprecation pages and AI SDK docs on 2026-12-04.
// Persisted provider configs validate against these enums: only drop an ID together with a
// config migration that moves saved configs off it (the latest is v137-to-v138), and keep it
// listed for one more release after that migration ships. A UI context can read storage before
// the background has migrated it, and a provider whose model fails to parse there reads with its
// kind's default model (`parseConfig`), which the next saved setting writes over the user's choice.
export const LLM_PROVIDER_MODELS = {
  // Shut down by OpenAI and moved off in v128-to-v129: gpt-4.1-nano and the gpt-5*-chat-latest
  // and gpt-5*-codex ids. gpt-5, gpt-5-mini (the default until 2026-06), gpt-5-nano and gpt-5-pro
  // shut down on 2026-12-11; v137-to-v138 moves them to the replacements OpenAI names. They stay
  // listed for one more release; drop them in the next update.
  // https://developers.openai.com/api/docs/deprecations
  openai: [
    "gpt-6-luna",
    "gpt-6.2-sol",
    "gpt-6.2-astra",
    "gpt-6.1-sol",
    "gpt-6.1-terra",
    "gpt-6-sol",
    "gpt-6-astra",
    "gpt-5.6-luna",
    "gpt-5.6-terra",
    "gpt-5.6-sol",
    "gpt-5.6",
    "gpt-5.5",
    "gpt-5.4-pro",
    "gpt-5.4",
    "gpt-5.4-mini",
    "gpt-5.4-nano",
    "gpt-5.2-pro",
    "gpt-5.2",
    "gpt-5.1",
    "gpt-5-pro",
    "gpt-5",
    "gpt-5-mini",
    "gpt-5-nano",
    "gpt-4.1",
    "gpt-4.1-mini",
    "gpt-4o",
    "gpt-4o-mini",
  ],
  azure: [
    "gpt-6-luna",
    "gpt-6-sol",
    "gpt-6-astra",
    "gpt-5.6-luna",
    "gpt-5.6-terra",
    "gpt-5.6-sol",
    "gpt-5.4-mini",
    "gpt-5.4",
    "gpt-5.4-pro",
    "gpt-5.4-nano",
    "gpt-5.3-chat",
    "gpt-5.2-chat",
    "gpt-5.1",
    "gpt-4.1",
    "gpt-4.1-mini",
    "gpt-4o",
    "gpt-4o-mini",
    "DeepSeek-V4-Flash",
    "DeepSeek-V4-Pro",
    "DeepSeek-V3.2",
    "DeepSeek-V3.1",
    "grok-4.3",
    "grok-4-20-non-reasoning",
    "grok-4-20-reasoning",
    "grok-4-1-fast-non-reasoning",
    "grok-4-1-fast-reasoning",
    "grok-4",
    "grok-code-fast-1",
  ],
  // deepseek-chat and deepseek-reasoner were retired on 2026-07-24; v119-to-v120 moves them off.
  // deepseek-flash is DeepSeek's alias for whichever V4.x Flash release is current (V4.1 Flash
  // 1017 as of 2026-12-04). V4 Flash is retired and the deepseek-v4-flash name only temporarily
  // routes to V4.1 Flash. v132-to-v133 moved configs to deepseek-flash and has shipped, so the id
  // is dropped; v137-to-v138 moves anyone who picked it again.
  // https://api-docs.deepseek.com/updates (reviewed 2026-12-04)
  deepseek: ["deepseek-flash", "deepseek-v4-pro"],
  // Shut down by Google and moved off in v128-to-v129: gemini-3-pro-preview,
  // gemini-3.1-flash-lite-preview, gemini-2.0-flash and the two image previews. gemini-2.5-pro
  // and gemini-2.5-flash shut down on 2026-12-01; v132-to-v133 moved configs and has shipped, so
  // they are dropped, and v137-to-v138 moves anyone who picked them again. gemini-4-argon shuts
  // down on 2026-12-15 and routes to gemini-4-carbon; v137-to-v138 moves saved configs there and
  // it stays listed for one more release. gemini-2.5-flash-lite is not deprecated.
  // https://ai.google.dev/gemini-api/docs/deprecations
  google: [
    "gemini-3.5-flash-lite",
    "gemini-4-neon",
    "gemini-4-hydrogen",
    "gemini-4-carbon",
    "gemini-4-argon",
    "gemini-3.8-flash",
    "gemini-3.7-flash",
    "gemini-3.1-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-flash-latest",
    "gemini-pro-latest",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-3.1-pro-preview",
    "gemini-3-flash-preview",
    "gemini-2.5-flash-lite",
    "gemini-2.5-flash-lite-preview-06-17",
  ],
  anthropic: [
    // https://platform.claude.com/docs/en/models/overview (reviewed 2026-11-21)
    // claude-opus-4-0, claude-sonnet-4-0, claude-opus-4-1 and (on 2026-11-30) claude-sonnet-4-5
    // are retired; v128-to-v129 moves them off.
    // https://platform.claude.com/docs/en/about-claude/model-deprecations
    "claude-haiku-5-5",
    "claude-sonnet-5-5",
    "claude-opus-5-5",
    "claude-haiku-4-5",
    "claude-sonnet-5",
    "claude-opus-5",
    "claude-fable-5-2",
    "claude-fable-5-1",
    "claude-fable-5",
    "claude-opus-4-8",
    "claude-opus-4-7",
    "claude-opus-4-6",
    "claude-sonnet-4-6",
    "claude-opus-4-5",
  ],
  siliconflow: ["Qwen/Qwen3-Next-80B-A3B-Instruct"],
  tensdaq: ["Qwen3-30B-A3B-Instruct-2507", "deepseek-v3.1"],
  atlascloud: [
    "deepseek-ai/deepseek-v4-flash",
    "deepseek-ai/deepseek-v4.1-flash",
    "deepseek-ai/deepseek-v4.1-flash-1017",
    "deepseek-ai/deepseek-v4-pro",
    "moonshotai/Kimi-K2-Instruct",
    "moonshotai/Kimi-K2-Instruct-0905",
    "moonshotai/kimi-k2.5",
    "qwen/qwen3.5-flash",
    "qwen/qwen3.5-plus",
    "qwen/qwen3.6-35b-a3b",
    "qwen/qwen3.6-plus",
    "qwen/qwen3.7-plus",
    "bytedance/doubao-seed-2.0-mini-260428",
    "bytedance/doubao-seed-2.0-lite-260428",
    "zai-org/glm-4.7",
    "zai-org/glm-5",
    "minimaxai/minimax-m2.7",
    "minimaxai/minimax-m3",
    "google/gemini-3.1-flash-lite",
  ],
  // Jalapeno Cloud addresses models by their catalog name verbatim — the id in an API
  // call is the same string shown on the models page (catalog JSON:
  // https://www.jalapeno-cloud.ai/token-api/v1/models). Narrowed to what suits translation:
  // the code-specialised (Kimi-K2.7-Code) and video-generation (Doubao-Seedance-*) entries
  // are left out, since neither buys anything here.
  // Hy3 and Qwen3-Next-80B-A3B-Instruct were delisted. GLM-5.2 is still in the catalog but is
  // dropped because GLM-5.3 supersedes it. v119-to-v120 moves all three off.
  jalapenocloud: [
    "GLM-5.3",
    "GLM-5.3-Flash",
    "GLM-5.1",
    "DeepSeek-V4.1-Flash",
    "DeepSeek-V4.1-Flash-1017",
    "DeepSeek-V4-Flash-0731",
    "DeepSeek-V4-Flash",
    "DeepSeek-V4-Pro",
    "Hy4-preview",
    "Kimi-K3.1-Pro",
    "Kimi-K3",
    "Kimi-K2.5",
    "MiniMax-M3.1-Flash",
    "MiniMax-M3",
    "Step-5-preview",
    "Qwen3.5-27B",
    "Qwen3.5-35B-A3B",
    "Qwen3.5-122B-A10B",
    "Qwen3.5-397B-A17B",
  ],
  // IF API is a relay in front of many vendors, so its catalog runs to dozens of models. These
  // are the six it recommends for translation, each confirmed by IF API on 2026-11-11 to answer
  // through cn.ifapi.org with reasoning turned off; any other id goes in as a custom model.
  ifapi: [
    "gpt-6-luna",
    "claude-haiku-5-5",
    "gpt-6.1-terra",
    "deepseek-v4.1-flash",
    "glm-5.3-flash",
    "minimax-m3.1-flash",
  ],
  "openai-compatible": ["use-custom-model"],
  "open-responses": ["use-custom-model"],
  xai: [
    "grok-4.3",
    "grok-4.7",
    "grok-4.6",
    "grok-4.5",
    "grok-4.20-non-reasoning",
    "grok-4.20-reasoning",
    "grok-4.20-0309-non-reasoning",
    "grok-4.20-0309-reasoning",
  ],
  // Bedrock: Claude Sonnet 4, Claude 3 Haiku, Llama 3.1 405B, the Llama 3.2 models and Cohere
  // Command R / R+ have reached end of life in every region Bedrock lists for them;
  // v137-to-v138 moves them off (the us. profiles too). They stay listed for one more release;
  // drop them in the next update.
  // https://docs.aws.amazon.com/bedrock/latest/userguide/model-lifecycle-legacy.html
  bedrock: [
    "us.anthropic.claude-haiku-5-5",
    "us.anthropic.claude-sonnet-5-5",
    "us.anthropic.claude-fable-5-2",
    "us.anthropic.claude-fable-5-1",
    "anthropic.claude-haiku-5-5",
    "anthropic.claude-sonnet-5-5",
    "anthropic.claude-opus-5-5",
    "us.anthropic.claude-sonnet-5",
    "amazon.titan-tg1-large",
    "amazon.titan-text-express-v1",
    "amazon.titan-text-lite-v1",
    "us.amazon.nova-2-lite-v1:0",
    "us.amazon.nova-premier-v1:0",
    "us.amazon.nova-pro-v1:0",
    "us.amazon.nova-lite-v1:0",
    "us.amazon.nova-micro-v1:0",
    "anthropic.claude-haiku-4-5-20251001-v1:0",
    "anthropic.claude-sonnet-4-20250514-v1:0",
    "anthropic.claude-sonnet-4-5-20250929-v1:0",
    "anthropic.claude-opus-4-20250514-v1:0",
    "anthropic.claude-opus-4-1-20250805-v1:0",
    "anthropic.claude-3-5-sonnet-20241022-v2:0",
    "anthropic.claude-3-5-sonnet-20240620-v1:0",
    "anthropic.claude-3-opus-20240229-v1:0",
    "anthropic.claude-3-sonnet-20240229-v1:0",
    "anthropic.claude-3-haiku-20240307-v1:0",
    "us.anthropic.claude-sonnet-4-20250514-v1:0",
    "us.anthropic.claude-sonnet-4-5-20250929-v1:0",
    "us.anthropic.claude-opus-4-20250514-v1:0",
    "us.anthropic.claude-opus-4-1-20250805-v1:0",
    "us.anthropic.claude-3-5-sonnet-20241022-v2:0",
    "us.anthropic.claude-3-5-sonnet-20240620-v1:0",
    "us.anthropic.claude-3-sonnet-20240229-v1:0",
    "us.anthropic.claude-3-opus-20240229-v1:0",
    "us.anthropic.claude-3-haiku-20240307-v1:0",
    "anthropic.claude-v2",
    "anthropic.claude-v2:1",
    "anthropic.claude-instant-v1",
    "cohere.command-text-v14",
    "cohere.command-light-text-v14",
    "cohere.command-r-v1:0",
    "cohere.command-r-plus-v1:0",
    "us.deepseek.r1-v1:0",
    "meta.llama3-8b-instruct-v1:0",
    "meta.llama3-70b-instruct-v1:0",
    "meta.llama3-1-8b-instruct-v1:0",
    "meta.llama3-1-70b-instruct-v1:0",
    "meta.llama3-1-405b-instruct-v1:0",
    "meta.llama3-2-1b-instruct-v1:0",
    "meta.llama3-2-3b-instruct-v1:0",
    "meta.llama3-2-11b-instruct-v1:0",
    "meta.llama3-2-90b-instruct-v1:0",
    "us.meta.llama3-2-1b-instruct-v1:0",
    "us.meta.llama3-2-3b-instruct-v1:0",
    "us.meta.llama3-2-11b-instruct-v1:0",
    "us.meta.llama3-2-90b-instruct-v1:0",
    "us.meta.llama3-1-8b-instruct-v1:0",
    "us.meta.llama3-1-70b-instruct-v1:0",
    "us.meta.llama3-3-70b-instruct-v1:0",
    "us.meta.llama4-scout-17b-instruct-v1:0",
    "us.meta.llama4-maverick-17b-instruct-v1:0",
    "mistral.mistral-7b-instruct-v0:2",
    "mistral.mixtral-8x7b-instruct-v0:1",
    "mistral.mistral-large-2402-v1:0",
    "mistral.mistral-small-2402-v1:0",
    "us.mistral.pixtral-large-2502-v1:0",
    "openai.gpt-oss-120b-1:0",
    "openai.gpt-oss-20b-1:0",
    "us.anthropic.claude-fable-5",
    "us.anthropic.claude-opus-4-8",
    "us.anthropic.claude-opus-4-7",
    "us.anthropic.claude-opus-4-6-v1",
    "us.anthropic.claude-opus-4-5-20251101-v1:0",
    "us.anthropic.claude-haiku-4-5-20251001-v1:0",
    "openai.gpt-oss-20b",
    "openai.gpt-oss-120b",
  ],
  // GroqCloud's on-demand chat catalog. Every other chat model it had is shut down (the Llama 3.x
  // ones stay for Enterprise only), and v128-to-v129 moves saved configs off them.
  // https://console.groq.com/docs/deprecations
  groq: ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"],
  deepinfra: [
    "Qwen/Qwen3.5-9B",
    "Qwen/Qwen3.8-27B",
    "deepseek-ai/DeepSeek-V4.1-Flash",
    "deepseek-ai/DeepSeek-V4.1-Flash-1017",
    "deepseek-ai/DeepSeek-V4-Flash",
    "deepseek-ai/DeepSeek-V4-Pro",
    "moonshotai/Kimi-K2.6",
    "google/gemma-4-31B-it",
    "meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8",
    "meta-llama/Llama-4-Scout-17B-16E-Instruct",
    "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    "meta-llama/Llama-3.3-70B-Instruct",
    "meta-llama/Meta-Llama-3.1-405B-Instruct",
    "meta-llama/Meta-Llama-3.1-70B-Instruct-Turbo",
    "meta-llama/Meta-Llama-3.1-70B-Instruct",
    "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo",
    "meta-llama/Meta-Llama-3.1-8B-Instruct",
    "meta-llama/Llama-3.2-11B-Vision-Instruct",
    "meta-llama/Llama-3.2-90B-Vision-Instruct",
    "mistralai/Mixtral-8x7B-Instruct-v0.1",
    "deepseek-ai/DeepSeek-V3",
    "deepseek-ai/DeepSeek-R1",
    "deepseek-ai/DeepSeek-R1-Distill-Llama-70B",
    "deepseek-ai/DeepSeek-R1-Turbo",
    "nvidia/Llama-3.1-Nemotron-70B-Instruct",
    "Qwen/Qwen2-7B-Instruct",
    "Qwen/Qwen2.5-72B-Instruct",
    "Qwen/Qwen2.5-Coder-32B-Instruct",
    "Qwen/QwQ-32B-Preview",
    "google/codegemma-7b-it",
    "google/gemma-2-9b-it",
    "microsoft/WizardLM-2-8x22B",
  ],
  // zai-glm-5-2, the Magistral and Mistral Medium snapshots, Pixtral and the open-* models are
  // retired; v128-to-v129 moves them to their successors. https://docs.mistral.ai/models
  mistral: [
    "mistral-small-latest",
    "zai-glm-5-3",
    "zai-glm-5-3-flash",
    "magistral-medium-latest",
    "magistral-small-latest",
    "ministral-14b-latest",
    "mistral-small-2603",
    "mistral-large-latest",
    "mistral-medium-latest",
    "mistral-medium-3",
    "mistral-medium-3.5",
    "ministral-3b-latest",
    "ministral-8b-latest",
  ],
  // Together AI: Qwen3.5 9B and the six after it are serverless chat models
  // (https://docs.together.ai/docs/serverless-models, reviewed 2026-12-04) that
  // @ai-sdk/togetherai also knows. Every other id except Qwen3.7 Max has been removed from
  // serverless inference (gpt-oss-120b on 2026-12-09) or is no longer in that table;
  // v137-to-v138 moves saved configs off them. They stay listed for one more release; drop them
  // in the next update. https://docs.together.ai/docs/deprecations
  togetherai: [
    "Qwen/Qwen3.5-9B",
    "deepseek-ai/DeepSeek-V4.1-Flash",
    "deepseek-ai/DeepSeek-V4.1-Flash-1017",
    "zai-org/GLM-5.3-Flash",
    "moonshotai/Kimi-K3",
    "MiniMaxAI/MiniMax-M3.1-Flash",
    "zai-org/GLM-5.2",
    "Qwen/Qwen3.5-397B-A17B",
    "Qwen/Qwen3.7-Max",
    "moonshotai/Kimi-K2.6",
    "deepseek-ai/DeepSeek-V4-Pro",
    "MiniMaxAI/MiniMax-M2.7",
    "zai-org/GLM-5.1",
    "openai/gpt-oss-20b",
    "openai/gpt-oss-120b",
    "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    "deepseek-ai/DeepSeek-V3",
    "meta-llama/Meta-Llama-3.3-70B-Instruct-Turbo",
    "Qwen/Qwen2.5-72B-Instruct-Turbo",
    "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo",
    "mistralai/Mixtral-8x22B-Instruct-v0.1",
    "mistralai/Mistral-7B-Instruct-v0.3",
    "databricks/dbrx-instruct",
    "google/gemma-2b-it",
  ],
  cohere: [
    "command-a-plus-05-2026",
    "command-a-03-2025",
    "command-a-reasoning-08-2025",
    "command-a-vision-07-2025",
    "command-a-translate-08-2025",
    "command-r-plus-08-2024",
    "command-r-08-2024",
    "command-r7b-12-2024",
  ],
  fireworks: [
    "accounts/fireworks/models/gpt-oss-120b",
    "accounts/fireworks/models/kimi-k2p6",
    "accounts/fireworks/models/firefunction-v1",
    "accounts/fireworks/models/deepseek-r1",
    "accounts/fireworks/models/deepseek-v3",
    "accounts/fireworks/models/llama-v3p1-405b-instruct",
    "accounts/fireworks/models/llama-v3p1-8b-instruct",
    "accounts/fireworks/models/llama-v3p2-3b-instruct",
    "accounts/fireworks/models/llama-v3p3-70b-instruct",
    "accounts/fireworks/models/mixtral-8x7b-instruct",
    "accounts/fireworks/models/mixtral-8x7b-instruct-hf",
    "accounts/fireworks/models/mixtral-8x22b-instruct",
    "accounts/fireworks/models/qwen2p5-coder-32b-instruct",
    "accounts/fireworks/models/qwen2p5-72b-instruct",
    "accounts/fireworks/models/qwen-qwq-32b-preview",
    "accounts/fireworks/models/qwen2-vl-72b-instruct",
    "accounts/fireworks/models/llama-v3p2-11b-vision-instruct",
    "accounts/fireworks/models/qwq-32b",
    "accounts/fireworks/models/yi-large",
    "accounts/fireworks/models/kimi-k2-instruct",
    "accounts/fireworks/models/kimi-k2-thinking",
    "accounts/fireworks/models/kimi-k2p5",
    "accounts/fireworks/models/minimax-m2",
  ],
  // Cerebras Shared Inference deprecated every other model it served (gemma-4-31b moved to
  // Dedicated Inference only); v128-to-v129 moves them to gpt-oss-120b.
  // https://inference-docs.cerebras.ai/support/deprecation
  cerebras: ["gpt-oss-120b"],
  replicate: ["meta/meta-llama-3.1-70b-instruct", "meta/meta-llama-3.1-8b-instruct"],
  perplexity: ["perplexity/sonar", "fast", "low", "medium", "high", "xhigh"],
  openrouter: [
    "google/gemma-4-31b-it:free",
    "openai/gpt-5.6-luna",
    "google/gemini-3.5-flash-lite",
    "deepseek/deepseek-v4.1-flash",
    "deepseek/deepseek-v4.1-flash-1017",
    "deepseek/deepseek-v4-flash",
    "x-ai/grok-4-fast:free",
    "openai/gpt-4.1-mini",
  ],
  ollama: ["gemma4:e2b", "gemma4:e4b", "gemma3:4b", "llama3.2:3b"],
  volcengine: [
    "doubao-seed-1-6-flash-250828",
    "doubao-seed-1-6-lite-251015",
    "doubao-seed-1-6-251015",
  ],
  minimax: [
    "MiniMax-M4",
    "MiniMax-M3.1-Flash",
    "MiniMax-M3",
    "MiniMax-M2.7",
    "MiniMax-M2.7-highspeed",
    "MiniMax-M2.5",
    "MiniMax-M2.5-highspeed",
    "MiniMax-M2.1",
    "MiniMax-M2.1-highspeed",
    "MiniMax-M2",
    "MiniMax-M2-Stable",
  ],
  // Model Studio, Beijing region (our default dashscope.aliyuncs.com endpoint). qwen-turbo,
  // qwq-plus, qwen3-max, qwen3-coder-plus and DeepSeek V3, V3.1, V3.2, R1 and V4 Flash went
  // offline in every region on 2026-10-10; v137-to-v138 moves them off. They stay listed for one
  // more release; drop them in the next update.
  // https://help.aliyun.com/zh/model-studio/model-depreciation (reviewed 2026-12-04)
  alibaba: [
    "qwen3.8-flash",
    "qwen4-max",
    "qwen3.8-max",
    "qwen3.7-max",
    "qwen3.7-flash",
    "qwen3.7-plus",
    "deepseek-v4.1-flash",
    "deepseek-v4.1-flash-1017",
    "deepseek-v4-flash",
    "deepseek-v4-pro",
    "kimi-k2.6",
    "glm-5.2",
    "qwen3-max",
    "qwen3.5-plus",
    "qwen3.5-flash",
    "qwen-plus",
    "qwen-flash",
    "qwen-turbo",
    "qwq-plus",
    "qwen3-coder-plus",
    "deepseek-v3.2",
    "deepseek-v3.1",
    "deepseek-r1",
    "deepseek-v3",
    "kimi-k2.5",
    "MiniMax-M2.5",
    "glm-5",
  ],
  // https://platform.kimi.ai/docs/models (reviewed 2026-11-21). The Moonshot V1 series and the K2
  // models other than kimi-k2.6 are deprecated; v128-to-v129 moves them to kimi-k3. kimi-k2.6 is
  // closed to accounts registered since 2026-11-01 and retires in late December 2026, so it is
  // no longer the default; drop it with a migration once Kimi turns it off.
  moonshotai: ["kimi-k3", "kimi-k3.1-pro", "kimi-k3.1-pro-highspeed", "kimi-k2.6"],
  huggingface: [
    "Qwen/Qwen3.5-9B",
    "Qwen/Qwen3.8-27B",
    "deepseek-ai/DeepSeek-V4.1-Flash",
    "deepseek-ai/DeepSeek-V4.1-Flash-1017",
    "deepseek-ai/DeepSeek-V4-Flash",
    "deepseek-ai/DeepSeek-V4-Pro",
    "moonshotai/Kimi-K2.6",
    "google/gemma-4-31B-it",
    "meta-llama/Llama-3.1-8B-Instruct",
    "meta-llama/Llama-3.1-70B-Instruct",
    "meta-llama/Llama-3.3-70B-Instruct",
    "meta-llama/Llama-4-Maverick-17B-128E-Instruct",
    "deepseek-ai/DeepSeek-V3.1",
    "deepseek-ai/DeepSeek-V3-0324",
    "deepseek-ai/DeepSeek-R1",
    "deepseek-ai/DeepSeek-R1-Distill-Llama-70B",
    "Qwen/Qwen3-32B",
    "Qwen/Qwen3-Coder-480B-A35B-Instruct",
    "Qwen/Qwen2.5-VL-7B-Instruct",
    "google/gemma-3-27b-it",
    "moonshotai/Kimi-K2-Instruct",
  ],
} as const

export const NON_API_TRANSLATE_PROVIDERS = ["google-translate", "microsoft-translate"] as const
export const NON_API_TRANSLATE_PROVIDERS_MAP: Record<
  (typeof NON_API_TRANSLATE_PROVIDERS)[number],
  string
> = {
  "google-translate": "Google Translate",
  "microsoft-translate": "Microsoft Translator",
}

export const PURE_TRANSLATE_PROVIDERS = [
  "google-translate",
  "microsoft-translate",
  "deeplx",
  "deepl",
] as const

/**
 * Model options configuration.
 * Flat list design: first match wins, more specific patterns should be placed first.
 * Options are matched by model name, not by provider.
 */
export const LLM_MODEL_OPTIONS: Array<{
  pattern: RegExp
  options: Record<string, JSONValue>
}> = [
  // Gemini - specific patterns first
  // The versionless aliases track the newest generation, which uses thinkingLevel;
  // Pro and Flash 3.7/3.8 do not accept "minimal".
  // https://ai.google.dev/gemini-api/docs/thinking
  {
    pattern:
      /^(?:gemini-pro-latest|gemini-3(?:\.1)?-pro-preview(?:-customtools)?|gemini-3\.[78]-flash|gemini-flash-latest)$/i,
    options: { thinkingConfig: { thinkingLevel: "low", includeThoughts: false } },
  },
  {
    pattern: /^gemini-flash(?:-lite)?-latest$/i,
    options: { thinkingConfig: { thinkingLevel: "minimal", includeThoughts: false } },
  },
  {
    pattern: /^gemini-3(?:\.\d+)?-.*?(?:-preview(?:-customtools)?)?$/i,
    options: { thinkingConfig: { thinkingLevel: "minimal", includeThoughts: false } },
  },
  // Gemini 4 rejects thinkingBudget, so it must not fall through to the default below.
  // Its docs do not list "minimal", so use "low" as for the Pro models.
  // https://ai-sdk.dev/providers/ai-sdk-providers/google#long-decode
  {
    pattern: /^gemini-4(?:\.\d+)?-/i,
    options: { thinkingConfig: { thinkingLevel: "low", includeThoughts: false } },
  },
  {
    pattern: /^gemini-2\.5-/i,
    options: { thinkingConfig: { thinkingBudget: 0, includeThoughts: false } },
  },
  {
    // Default for all other Gemini models
    pattern: /^gemini-/i,
    options: { thinkingConfig: { thinkingBudget: 0, includeThoughts: false } },
  },

  // Claude - use the lowest supported thinking setting.
  // https://platform.claude.com/docs/en/build-with-claude/thinking
  {
    // Adaptive-only: these reject `thinking: disabled`, so lower the effort instead.
    pattern: /^claude-(?:opus-5-5|fable-5(?:-[12])?)$/i,
    options: { effort: "low" },
  },
  {
    pattern: /^claude-sonnet-5-5$/i,
    options: { thinking: { type: "between_tools" } },
  },
  {
    pattern: /^claude-/i,
    options: { thinking: { type: "disabled" } },
  },

  // OpenAI reasoning models - use the lowest supported reasoning effort
  {
    pattern: /^(?:o1|o3|o4-mini)(?:-|$)/i,
    options: { reasoningEffort: "minimal" },
  },

  // OpenAI GPT-5 and GPT-6 - the lowest reasoning effort each model accepts, unless noted.
  // The accepted range is noted on each entry. The chat-latest variants are left out on
  // purpose: their docs do not advertise reasoning.effort.
  // https://ai-sdk.dev/providers/ai-sdk-providers/openai (reviewed 2026-11-21)
  {
    // Accepts low to max: cannot turn reasoning off.
    pattern: /^(?:openai\/)?gpt-6\.(?:1-sol|2-(?:sol|astra))$/i,
    options: { reasoningEffort: "low" },
  },
  {
    // Accepts none to max.
    pattern: /^(?:openai\/)?gpt-6\.1-terra$/i,
    options: { reasoningEffort: "none" },
  },
  {
    // Accepts low to max.
    pattern: /^(?:openai\/)?gpt-6-astra$/i,
    options: { reasoningEffort: "low" },
  },
  {
    // Accepts none to max, but recommends medium rather than the floor (since #2241).
    pattern: /^(?:openai\/)?gpt-6-sol$/i,
    options: { reasoningEffort: "medium" },
  },
  {
    // Accepts none to max, but recommends medium rather than the floor (since #2241).
    pattern: /^(?:openai\/)?gpt-6-luna$/i,
    options: { reasoningEffort: "medium" },
  },
  {
    // Accepts none to max.
    pattern: /^(?:openai\/)?gpt-5\.6(?:-(?:luna|terra|sol))?$/i,
    options: { reasoningEffort: "none" },
  },
  {
    // Accepts medium to xhigh.
    pattern: /^gpt-5\.[24]-pro$/i,
    options: { reasoningEffort: "medium" },
  },
  {
    // Accepts high only.
    pattern: /^gpt-5-pro$/i,
    options: { reasoningEffort: "high" },
  },
  {
    // Accepts none to xhigh.
    pattern: /^(?:gpt-5\.5|gpt-5\.4|gpt-5\.4-mini|gpt-5\.4-nano|gpt-5\.2)$/i,
    options: { reasoningEffort: "none" },
  },
  {
    // Accepts none to high.
    pattern: /^(?:gpt-5\.1|gpt-5\.1-codex|gpt-5\.1-codex-mini)$/i,
    options: { reasoningEffort: "none" },
  },
  {
    // Accepts minimal to high.
    pattern: /^(?:gpt-5|gpt-5-mini|gpt-5-nano|gpt-5-codex)$/i,
    options: { reasoningEffort: "minimal" },
  },

  // Grok 4.3 can disable thinking; 4.5, 4.6 and 4.7 cannot.
  {
    pattern: /^grok-4\.3$/i,
    options: { reasoningEffort: "none" },
  },
  {
    pattern: /^grok-4\.[567]$/i,
    options: { reasoningEffort: "low" },
  },
  {
    pattern: /^grok-4\.20-0309-reasoning$/i,
    options: { reasoningEffort: "low" },
  },

  // OpenAI-compatible reasoning models exposed by Groq/Cerebras and similar providers
  {
    pattern: /^(?:openai\/|accounts\/fireworks\/models\/)?gpt-oss-(?:20|120)b$/i,
    options: { reasoningEffort: "low" },
  },

  // Volcengine Doubao Seed models - disable thinking by default.
  // Keep the version suffix optional because non-Volcengine providers may expose the same model family without it.
  {
    pattern:
      /(?:^|\/)doubao-seed-(?:code-preview|1[.-](?:6(?:-(?:flash|vision))?|8)|2[.-]0-(?:lite|mini|pro|code-preview))(?:-\d{6})?$/i,
    options: { thinking: { type: "disabled" } },
  },

  // DeepSeek reasoning models - disable thinking by default.
  // `deepseek-flash` is the alias for the current V4.x Flash release. Hosts serving the open
  // weights use the point release and an optional MMDD snapshot suffix (V4.1-Flash-1017,
  // V4-Flash-0731, V4-Pro-0813).
  {
    pattern: /(?:^|\/)deepseek-(?:reasoner|flash|v4(?:\.\d+)?-(?:flash|pro)(?:-\d{4})?)$/i,
    options: { thinking: { type: "disabled" } },
  },

  // Cohere reasoning models - disable thinking by default
  {
    pattern: /^command-a-reasoning(?:-.+)?$/i,
    options: { thinking: { type: "disabled" } },
  },

  // MiniMax reasoning-capable models - disable thinking/history by default.
  // Keep this provider-agnostic because recommendation matching is model-name based.
  // MiniMax-M3.1-Flash must not match: it always thinks and errors on `thinking: disabled`.
  {
    pattern: /(?:^|\/)minimax-m(?:2(?:[.-].*)?|3)$/i,
    options: { thinking: { type: "disabled" }, reasoningHistory: "disabled" },
  },

  // Fireworks reasoning-focused models - disable thinking/history by default
  {
    pattern: /^accounts\/fireworks\/models\/(?:kimi-k2(?:[a-z0-9.-].*)?|minimax-m2(?:[.-].*)?)$/i,
    options: { thinking: { type: "disabled" }, reasoningHistory: "disabled" },
  },

  // Kimi K2 models - disable thinking/history by default.
  // Keep instruct variants untouched; they should not receive Moonshot's `thinking` options.
  // Keep this broad because recommendation matching is model-name based rather than provider-scoped.
  {
    pattern: /(?:^|\/)kimi-k2(?!-instruct(?:[a-z0-9.-].*)?$)(?:[a-z0-9.-].*)?$/i,
    options: { thinking: { type: "disabled" }, reasoningHistory: "disabled" },
  },
  // Kimi K3 and K3.1 Pro always reason and do not accept the K2 thinking options. Hosts such as
  // Together AI prefix the id (moonshotai/Kimi-K3).
  {
    pattern: /(?:^|\/)kimi-k3(?:\.1-pro(?:-highspeed)?)?$/i,
    options: { reasoningEffort: "low" },
  },

  // Namespaced Qwen3 models - disable reasoning by default.
  // Keep this before the broad Qwen rule so OpenAI-compatible Qwen3 ids can use reasoningEffort.
  {
    pattern: /(?:^|\/)qwen\/qwen3(?!.*[/.-](?:thinking|qwq)(?:[/.-]|$))[a-z0-9.-]*$/i,
    options: { reasoningEffort: "none" },
  },

  // Qwen models - disable thinking by default.
  // Keep this broad because recommendation matching is model-name based rather than provider-scoped.
  // Exclude Cerebras-style `qwen-3-*` ids; they do not support Alibaba's `enableThinking`.
  // Keep explicit thinking-only variants (for example `qwq-*` and `*-thinking`) untouched.
  {
    pattern: /(?:^|\/)qwen(?!-3-)(?!.*[/.-](?:thinking|qwq)(?:[/.-]|$)).*$/i,
    options: { enableThinking: false },
  },

  // GLM models - disable thinking (compatibility issues)
  {
    pattern: /(?:^|\/)GLM-/i,
    options: { thinking: { type: "disabled" } },
  },
]
