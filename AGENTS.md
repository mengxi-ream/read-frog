# AGENTS.md

## Comments

Nothing checks a comment, so a wrong one stays wrong, and agents act on it.

- Comment only what the code cannot say: why it is done this way and not the
  obvious way, a fact from outside the code (an API's quirk, a provider's
  limit, an incident), or an order or invariant that a refactor could break.
- Do not restate the code. A clearer name, a type or a smaller function is
  better than a comment that explains one.
- Put an invariant that matters in a test, a type or a lint rule. The comment
  can then point to it in a few words, or go.
- When a change makes a comment wrong, fix or delete it in the same change.
  Leave other comments alone: a drive-by cleanup conflicts with every open
  branch.
- Add a rule to this file only when agents get it wrong without one and the
  code cannot show it. A check that fails is better than a rule.

## Testing Notes

- `src/utils/host/translate/api/__tests__/free-api.test.ts` depends on live external translation services.
- When running tests locally as an AI agent, set `SKIP_FREE_API=true`.
- If `SKIP_FREE_API=true` is set, treat `free-api.test.ts` as intentionally skipped during local validation.

## Site Rules Notes

- `src/utils/site-rules/built-in/rules.json` is also published to installed extensions on every merge to `main` that changes it (`.github/workflows/publish-site-rules.yml`), and they pick it up within about six hours. Code still only ships with a release.
- If a rule depends on code in the same PR, set `"minExtensionVersion"` on it to the version that code will ship in: the current `package.json` version with the patch number bumped. Older versions keep their bundled copy of the rule, or skip a new one. A rule using a field that older versions don't know gets the same treatment from them automatically.
- Deleting a rule removes it from every installed version within about six hours. If new code makes a rule unnecessary, keep the rule until that code is released and delete it in a follow-up PR.
- Rule CSS can't load anything (`url(`, `image-set(`, `image(`, `src(`, `@import`), and no CSS string may end in a hex escape such as `\75`, with or without a carriage return after it, or installed extensions refuse the rule.

## PR Notes

- PR titles must use conventional commit format, such as `fix(subtitles): ...`; avoid extra prefixes like `[codex]`.
- User-facing fixes and features should include a `.changeset/*.md` file for `@read-frog/extension` unless the change intentionally does not need a release. use conventional commit format for the changeset content.
