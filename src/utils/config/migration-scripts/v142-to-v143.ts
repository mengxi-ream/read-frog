/**
 * Migration script from v142 to v143.
 *
 * Changes no data. v143 checks a config part by part: a part that fails
 * validation is repaired on its own instead of the whole config being reset,
 * and references between parts (a feature's provider, an action's provider,
 * the Note suggestion action) are checked where they are used, not by the
 * schema. Names of providers and custom actions no longer have to be unique;
 * both are known by their ids.
 *
 * The CONFIG_SCHEMA_VERSION bump is what protects older builds: a v143 config
 * may hold a reference to a provider that is gone, or two providers with the
 * same name, which the v142 schema rejects as a whole. An older build refuses
 * a v143 config (import, Google Drive, backups) instead of taking it in.
 *
 * IMPORTANT: This is a frozen snapshot. It imports nothing from the evolving
 * application code.
 */
export function migrate(oldConfig: any): any {
  return oldConfig
}
