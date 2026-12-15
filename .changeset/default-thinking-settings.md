---
"@read-frog/extension": patch
---

fix(providers): turn thinking down by default for OpenRouter, Alibaba and Mistral models, so translation doesn't wait on long thinking. When you haven't set provider options yourself, OpenRouter's Gemini, Claude, Grok, GLM, MiniMax, Qwen and GPT-5 models now think at the lowest effort each model allows, Alibaba's DeepSeek V4 and GLM 5 models stop thinking, and Mistral's GLM 5.3 models think at low effort. The provider options field and its recommendation button show these defaults for those providers. xAI's grok-4.20-0309-reasoning no longer gets a reasoning effort that xAI rejects.
