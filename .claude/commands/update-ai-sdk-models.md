Update AI SDK provider models by scraping the latest data from Vercel AI SDK docs and syncing with `LLM_PROVIDER_MODELS`.

The model lists live in `@read-frog/providers`, in the read-frog-monorepo checkout (`packages/providers/`), so Steps 2–6 edit that package and need its release before this extension can use them; Step 8 moves this repo onto the release. The config migration in Step 7 stays in this repo.

Work through the steps below in order. Where a step says to ask the user, stop and wait for their answer rather than deciding yourself.

---

## Step 1: Scrape

Run the scraper and read the output:

```bash
pnpm scrape:ai-sdk-models
```

Then read `scripts/output/ai-sdk-provider-models.json`. Parse the JSON. Note `meta.totalModels` and `meta.providersSucceeded`. If there are entries in `errors`, warn the user.

## Step 2: Read current state

Read `packages/providers/src/models.ts` and extract all keys from `LLM_PROVIDER_MODELS`.

## Step 3: Match providers

For each key in `LLM_PROVIDER_MODELS`, find a matching provider in the scraped data's `providers` array (each has a `slug` field):

1. **Exact match**: codebase key === scraped slug
2. **Fuzzy match**: scraped slug contains the codebase key, or codebase key contains the scraped slug (e.g., codebase `google` matches scraped slug `google-generative-ai`)
3. **No match**: skip this provider (preserve its models as-is)

Present the full mapping table to the user for confirmation before proceeding:

```
Provider Key     → Scraped Slug         (Status)
openai           → openai               ✅ exact
google           → google-generative-ai ✅ fuzzy
openai-compatible → (none)              ⏭️ skip
...
```

Wait for user confirmation. If the user corrects any mapping, apply their corrections.

## Step 4: Compare & update each matched provider

For each matched provider:

1. Collect ALL model names from ALL `tables[].models[].model` entries in the scraped provider
2. Get the current model list from `LLM_PROVIDER_MODELS[key]`
3. Identify:
   - **New models**: in scraped data but not in current list
   - **Missing models**: in current list but not in scraped data

For **new models**: prepend them to the array (newer models first).

For **missing models**: present them to the user and ask whether to remove each one. Some models may be intentionally kept even if not on the AI SDK docs page.

Edit `packages/providers/src/models.ts` to update `LLM_PROVIDER_MODELS` with the changes. Preserve the `as const` assertion and existing formatting style (double quotes, trailing commas, one model per line).

## Step 5: Check `LLM_MODEL_OPTIONS`

Read the `LLM_MODEL_OPTIONS` array from `packages/providers/src/models.ts`. For each newly added model (from Step 4), check if it matches any existing `pattern` regex in `LLM_MODEL_OPTIONS`.

Report any new models that do NOT match any pattern:

```
⚠️ New models without LLM_MODEL_OPTIONS coverage:
  - openai: o4-mini (no pattern matches)
  - google: gemini-2.5-ultra (matches /^gemini-/ ✅ — never mind)
```

Do NOT auto-edit `LLM_MODEL_OPTIONS`. Only flag for user awareness.

## Step 6: Check `DEFAULT_LLM_PROVIDER_MODELS`

Read `packages/providers/src/defaults.ts` and find `DEFAULT_LLM_PROVIDER_MODELS`.

For each provider that had models updated in Step 4, check if its current default `model` value still exists in the updated `LLM_PROVIDER_MODELS` list.

If a default model was **removed** (deprecated):
- Suggest the first model in the updated list as replacement
- Ask the user to confirm before changing

If the default model still exists in the list, do nothing.

## Step 7: Migration script (only if models were removed)

If ANY models were removed in Step 4, you MUST create a config migration script so that users whose active model was removed get migrated to a working default.

### 7a. Bump config version

Read `src/utils/constants/config.ts` and increment `CONFIG_SCHEMA_VERSION` by 1 (e.g., 55 → 56).

### 7b. Create migration script

Create a new file at `src/utils/config/migration-scripts/vXXX-to-vYYY.ts` following the existing naming convention.

**Critical rule**: The migration script must use **hardcoded string literals** for both the removed model names and the replacement default model names. NEVER import or reference runtime variables like `DEFAULT_LLM_PROVIDER_MODELS` or `LLM_PROVIDER_MODELS` — those change with future updates, but a migration is a snapshot of a specific point-in-time transformation.

Template:

```typescript
/**
 * Migration script from vXXX to vYYY
 * - Moves providers whose model was removed from LLM_PROVIDER_MODELS to that
 *   provider's default model at the time of this update.
 *
 * IMPORTANT: Model names are hardcoded inline. Migration scripts are frozen
 * snapshots - never import constants, helpers, or shared types.
 */

const REMOVED_MODELS: Record<string, { removed: string[]; default: string }> = {
  openai: { removed: ["gpt-4-turbo"], default: "gpt-5-mini" },
  // ... one entry per provider that had removals
}

export function migrate(oldConfig: any): any {
  const providersConfig = oldConfig?.providersConfig
  if (!Array.isArray(providersConfig)) return oldConfig

  const newProvidersConfig = providersConfig.map((provider: any) => {
    const entry = REMOVED_MODELS[provider?.provider]
    if (!entry) return provider

    const currentModel = provider.model?.model
    if (currentModel && entry.removed.includes(currentModel)) {
      return {
        ...provider,
        model: {
          ...provider.model,
          model: entry.default,
        },
      }
    }
    return provider
  })

  return { ...oldConfig, providersConfig: newProvidersConfig }
}
```

### 7c. Registration

Nothing to register: `src/utils/config/migration.ts` picks up every `migration-scripts/v*-to-v*.ts` file automatically and checks that the version chain is continuous, so the file name must match the bumped `CONFIG_SCHEMA_VERSION`.

### 7d. Add test data

Follow the existing test pattern in `src/utils/config/__tests__/example/`. Create a new version file with test series covering:
- A provider using a removed model → should be migrated to the default
- A provider using a non-removed model → should be unchanged

## Step 8: Verify

This repo type-checks and tests against the installed `@read-frog/providers`, whose config schema accepts only the model ids its `LLM_PROVIDER_MODELS` lists. So a Step 7 migration to a new model id fails until the installed package has it. Once the package is released, set `@read-frog/providers` in `package.json` to the new exact version, and `@read-frog/api-contract` and `@read-frog/definitions` to the exact versions it depends on (`npm view @read-frog/providers@<version> dependencies`), so the lockfile keeps one copy of each. Then run `pnpm install`.

To check before the release, `WXT_USE_LOCAL_PACKAGES=true pnpm exec wxt prepare` points the type check at the monorepo checkout's source (`../read-frog-monorepo`, or `WXT_MONOREPO_PATH`; see `wxt.config.ts`), and `WXT_USE_LOCAL_PACKAGES=true pnpm test` runs the tests against it. This aliases every `@read-frog/*` package, so errors can also come from their other unreleased changes. Run `pnpm exec wxt prepare` without the flag afterwards.

Run type checking and the tests:

```bash
pnpm type-check
pnpm test
```

`pnpm test` includes `src/utils/config/__tests__/migration-scripts/all-migrations.test.ts`, which parses every config in the latest `src/utils/config/__tests__/example/` file (Step 7d) with the config schema, so a migrated model id the package does not list fails there. If there are errors related to the changes, fix them. Re-run until clean.

## Step 9: Summary

Print a summary table:

```
Provider     | Added | Removed | Notes
-------------|-------|---------|------
openai       |     3 |       1 | removed: gpt-4-turbo
google       |     2 |       0 |
anthropic    |     0 |       0 | no changes
xai          |     1 |       0 |
(skipped)    |     — |       — | openai-compatible, siliconflow, ...
```

Include total counts at the bottom.
