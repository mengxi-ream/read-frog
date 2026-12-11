---
"@read-frog/extension": patch
---

refactor(providers): Use the shared `@read-frog/providers` package for provider settings, model lists, the AI SDK models and the Google, Microsoft, DeepL and DeepLX clients. A DeepLX API key containing `$&` or `$'` now reaches the server intact.
