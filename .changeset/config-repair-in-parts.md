---
"@read-frog/extension": patch
---

fix(config): repair a config that fails validation part by part instead of resetting all of it. A bad setting falls back to its default, a provider or AI action that cannot be fixed is dropped on its own, and API keys, providers and actions that are fine stay as they were; the config as it was goes into the config backups first. Page, selection and input translation whose provider was deleted or turned off ask you to choose again, and the options page shows which choices need a new one, including a deleted action picked for the save suggestion
