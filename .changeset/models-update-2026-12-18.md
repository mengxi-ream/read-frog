---
"@read-frog/extension": patch
---

feat(providers): add GPT-6.3 Astra, Gemini Helium, Mistral 5, MiniMax M4 and DeepSeek V4.1 Flash 1214, and move providers off two models no longer served

The model menus add OpenAI's GPT-6.3 Astra, Google's Gemini Helium, Mistral 5 Flash and Mistral 5 Nano, and MiniMax M4 and M4 Highspeed, each with its thinking turned down as far as the model allows. They also add the DeepSeek V4.1 Flash 1214 snapshot on Alibaba, Atlas Cloud, DeepInfra, Hugging Face, Jalapeno Cloud, OpenRouter and Together AI, with the same thinking settings as the 1017 snapshot on each host. Together AI's Qwen3.7 Max and OpenRouter's free Grok 4 Fast are no longer served, so they leave the menus, and saved providers still on them move to Qwen3.5 9B and the free Gemma 4 31B, on every synced device.
