# Migrations and cloud sync

Cloud sync (`src/utils/config-sync/`) keeps some parts of the config in step
between a user's browsers, through the cloud:

- the AI actions (`selectionToolbar.customActions`),
- the built-in actions' settings (`selectionToolbar.builtInActions`),
- the providers (`providersConfig`), except their API keys and headers.

The rule for every migration that touches these parts: **upgrading the
extension never writes anything to the cloud.** A device on the new version and
one still on the old version read the same records; only what the user changes
goes up.

## What a migration that touches a synced value must do

1. **Register a read conversion** in
   `src/utils/config-sync/read-conversions.ts` (`READ_CONVERSIONS`) when it
   changes how a synced value is stored, or replaces a value with another.
   The conversion tells this build how to read the value the way an older
   build wrote it, so the cloud's copy reads the way the migrated config does.
   Without one, the migrated value differs from the cloud's, looks like a
   change the user made, and goes up to the cloud for every other device.

   - Leave out `releasedAt` for a change of form, where the old value means
     the same whenever it was written (a field renamed, a unit changed).
   - Set `releasedAt` to the release time of the build with the migration
     when the migration replaces a choice. A value last changed before then
     was there when the migration ran and is converted; one changed later is
     the user's own choice, made on a build that knew the new values, and is
     kept.

2. **Never touch the fields' change times.** The sync state keeps when each
   synced field was last changed; a migration only rewrites the config. The
   change tracker skips the migration's write (`initializeConfig` announces it
   with `expectConfigWrite`), and comparing with the cloud goes through the
   read conversions above.

3. **Never replace the user's choice based on something only this device
   knows.** A migration like `v117-to-v118` (moving actions whose provider has
   no API key onto the Built-in AI) decides from the API keys, which never
   leave the device: two devices of one user would migrate the same action
   differently, and each would take the other's value for a change. Write no
   more migrations of that kind. Decide at run time instead, where the
   device's own state belongs.

## Checklist

- Does the migration change anything under `selectionToolbar.customActions`,
  `selectionToolbar.builtInActions` or `providersConfig` (other than
  `apiKey` / `headers`)?
  - No: nothing to do here.
  - Yes: add the read conversion, with or without `releasedAt`, and a test
    in `src/utils/config-sync/__tests__/scenarios.test.ts` that a device
    migrating the value pushes nothing (see "does not push what a migration
    changed").
- Does it decide from API keys, or anything else only this device has?
  Then it should not be a migration.
- A new kind of value that older builds would misread (not just a new field,
  which older builds keep as it is) needs `CONFIG_SYNC_FORMAT` raised in
  `src/utils/config-sync/constants.ts`, so older builds lock those records
  ("Available after update") instead of misreading them.
