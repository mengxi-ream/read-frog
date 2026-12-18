Add a new AI provider to the Read Frog extension: $ARGUMENTS.

`git show 5a3d688f` (the Atlas Cloud provider) is the reference for every file an addition touches. Some of its code has moved since; the checklist below names where each piece lives now. Steps 2–7 edit `@read-frog/providers` in the read-frog-monorepo checkout (`packages/providers/`), which must be released before this extension can use the provider (step 11 moves this repo onto the release); the logo, options page, locales and migrations stay here.

1. Parse the provider id from the arguments (e.g. "openrouter", "mistral") and check it is not already a key of `LLM_PROVIDER_MODELS`. If the arguments don't give the models, default model, base URL or description, ask the user.
2. Decide how the provider is built:
   - Dedicated: it has its own AI SDK package (`@ai-sdk/<name>` or a community one such as `ai-sdk-ollama`). Look it up with context7 and install it in `packages/providers`.
   - OpenAI-compatible: no dedicated package. It goes through `@ai-sdk/openai-compatible`, which is already installed, and needs a base URL.
3. `packages/providers/src/models.ts`: add a `LLM_PROVIDER_MODELS` entry. It is a single list of model ids per provider, with no read/translate split. If the ids carry a vendor prefix (Atlas Cloud's `deepseek-ai/deepseek-v4-flash`), check that the matching `LLM_MODEL_OPTIONS` patterns still apply.
4. `packages/providers/src/provider-types.ts`: add the id to `TRANSLATE_PROVIDER_TYPES`, `LLM_PROVIDER_TYPES`, `API_PROVIDER_TYPES` and `ALL_PROVIDER_TYPES`, then to `DEDICATED_LLM_PROVIDER_TYPES` (dedicated) or `HOSTED_OPENAI_COMPATIBLE_LLM_PROVIDER_TYPES` (OpenAI-compatible). Add it to `TOP_LEVEL_REASONING_PROVIDER_TYPES` only if its SDK takes a top-level `reasoning` option.
5. `packages/providers/src/schemas.ts`: add an entry to `llmProviderConfigSchemaList`, extending `baseOpenAICompatibleLLMProviderConfigSchema` for OpenAI-compatible providers or `baseAPIProviderConfigSchema` for dedicated ones (with `...topLevelReasoningConfigSchema` if you added it to that list).
6. Dedicated providers only: add the SDK package to `packages/providers/package.json`, import the factory in `packages/providers/src/ai-sdk/model.ts` and add it to `DEDICATED_PROVIDER_FACTORY_BY_TYPE`. OpenAI-compatible providers such as atlascloud stay out of that map; `getLanguageModelForConfig` builds them with `createOpenAICompatible`.
7. `packages/providers/src/defaults.ts`:
   - `DEFAULT_LLM_PROVIDER_MODELS`: the default model
   - `PROVIDER_INFO`: name and website. `apiKeyUrl` and `sponsor` are optional.
   - In this repo, `PROVIDER_LOGOS` in `src/utils/constants/providers.ts`: the logo, either from Lobe Icons via `getLobeIconsCDNUrlFn` (`src/utils/logo.ts`) or a local file in `src/assets/providers/`.
   - `DEFAULT_PROVIDER_CONFIG`: id `<provider>-default`, plus `baseURL` for OpenAI-compatible providers
   - `PROVIDER_URL_PLACEHOLDERS`: the base URL shown in the form
   - `DEFAULT_PROVIDER_CONFIG_LIST`: only if the user asks. A provider there is a default provider for config sync for good. Fresh installs start with none of its API providers (`buildDefaultProviderConfigList` in this repo's `src/utils/constants/providers.ts`), so only existing users get it, through a config migration (see `src/utils/config/migration-scripts/v122-to-v123.ts` and `.agents/skills/migration-scripts/SKILL.md`).
8. Options page: the add-provider dialog and provider cards in `src/entrypoints/options/pages/api-providers/providers-config/` read from `PROVIDER_ITEMS` and `PROVIDER_GROUPS`, so most additions need no component changes. Atlas Cloud touched them only for its sponsor badge.
9. Locales: add the description to every `src/locales/*.yml` under `options.apiProviders.providers.description.<camelCase id>`, the key `getDefaultProviderDescription` looks up.
10. Tests: extend the existing suites. In the package, `src/__tests__/defaults.test.ts` lists the OpenAI-compatible provider types and checks URL placeholders and `src/__tests__/models.test.ts` covers `LLM_MODEL_OPTIONS`. Here, `src/utils/constants/__tests__/config.test.ts` covers the default provider list, and `src/utils/config/__tests__/init.test.ts` the providers a fresh install starts with.
11. This repo type-checks and tests against the installed `@read-frog/providers`, so `PROVIDER_LOGOS` (step 7) fails the type check until the installed package has the new provider. Once the package is released:
    - In `package.json`, set `@read-frog/providers` to the new exact version, and `@read-frog/api-contract` and `@read-frog/definitions` to the exact versions it depends on (`npm view @read-frog/providers@<version> dependencies`), so the lockfile keeps one copy of each. Run `pnpm install`.
    - Run `pnpm exec wxt prepare` to regenerate the i18n types, then `pnpm type-check` and `pnpm test`.

    To check before the release, `WXT_USE_LOCAL_PACKAGES=true pnpm exec wxt prepare` points the type check at the monorepo checkout's source (`../read-frog-monorepo`, or `WXT_MONOREPO_PATH`; see `wxt.config.ts`), and `WXT_USE_LOCAL_PACKAGES=true pnpm test` runs the tests against it. This aliases every `@read-frog/*` package, so errors can also come from their other unreleased changes. Run `pnpm exec wxt prepare` without the flag afterwards.
