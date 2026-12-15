---
"@read-frog/extension": patch
---

fix(providers): turn thinking down by default for more OpenRouter, Alibaba and Mistral models, so translation doesn't wait on long thinking. When you haven't set provider options yourself, these OpenRouter models now think at the lowest effort each one allows: Gemini 3 Flash Preview, 3.1 Pro Preview, 3.1 Flash Lite, 3.5 to 3.8 Flash and Gemini 4; Claude 5 and later, including Haiku 5.5; Grok 4.3 to 4.7; GLM 5.2 to 5.4; MiniMax M3.1 Flash and M4; Qwen 3.8 Max, Qwen 3.8 2.4T and Qwen 4; and GPT-5.1, 5.2, 5.4 and 5.5, but not their pro, codex, chat or batch versions. Older OpenRouter models, such as Claude 4.x and the first GPT-5 models, keep OpenRouter's own default. Alibaba's DeepSeek V4 and GLM 5 models stop thinking, and Mistral's GLM 5.3 models think at low effort. The provider options field and its recommendation button show these defaults for those providers. xAI's grok-4.20-0309-reasoning no longer gets a reasoning effort that xAI rejects.
