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
   - Set `releasedAt` when the migration replaces a choice. A value last
     changed before then was there when the migration ran and is converted;
     one changed later is the user's own choice, made on a build that knew
     the new values, and is kept.
     - Use the time you write the migration (the day its PR is merged is
       fine). It must be a moment already past, never a planned release
       date.
     - Too early costs little: a few values changed on old builds in between
       stay as they were, unconverted.
     - Too late overrides values users chose on the new build.
   - `convert(value, record)` gets the old value and the record as the cloud
     has it (`{ id, data, fieldTimes }`, every field as written). A
     conversion may go by the record's id, by a field that never changes once
     the record is made (a provider's `provider` type), and by the old value.
     Not by another field that can change: another device can change that
     field and leave this one alone, and the same value would then read two
     ways.
   - A conversion may give a built-in action or a default provider its
     default value. Nothing special is needed: on both sides, only what
     differs from the defaults is compared, so it is no change either.
   - **A conversion stays once it is registered. Never remove one.** The
     cloud's old value goes away only when someone changes the field, or the
     record is pushed whole. A field nobody touches again can keep its old
     value in the cloud for years, and any device that reads it then still
     needs the conversion. So a migration being long past is no reason to
     drop its conversion: `READ_CONVERSIONS` only grows, a few lines each.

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

## Adding a field to a synced record

Give the field a default in the schema, or leave it optional with no
default. No read conversion is needed, and no new sync format. Older builds
keep a field they do not know as it is.

A provider syncs every field of its schema but its API key and headers. The
fields an action syncs are listed by hand in `config-sync/format.ts`:
`AI_ACTION_FIELDS` and `BUILT_IN_ACTION_FIELDS`. Add a new field of an action
to its list too, or it never syncs, and a landing from the cloud drops it on
this device. A test fails until it is listed.

The sync engine makes sure of two things:

- **The update writes nothing of the field to the cloud.** A record the cloud
  has without the field reads, on the new build, as the schema's default, the
  same as what the device has.
- **A value others set before the update survives it.** A device of a newer
  build may have set the field already, and the cloud keeps that value; the
  old build here could not. At the first sync after the update, a field the
  build before did not know takes the cloud's value instead of counting as a
  change. (The sync state keeps which fields each kind of record had to the
  build that last synced.)

**Do not let the migration work out a value for each record from its other
fields.** On a record the cloud has, the field takes the cloud's value at the
first sync after the update (the schema's default, when the cloud's record
has none), and the worked-out value is gone. Devices that sync would end up
with other values than those that do not. When the value has to depend on
other fields, work it out at run time, from a field left with no value.

## Adding a default provider

A migration that puts a new default provider (a record every device starts
with) into the config writes nothing of it to the cloud: it is at its
defaults, which the cloud does not keep. A device of the newer build may have
deleted it already, before this one updated. That deletion stands: at the
first sync after the update, a record every device starts with that this
build is the first to have, and that the cloud has as deleted, is deleted
here too, rather than taken for one the user brought back. (The sync state
keeps which such records each kind had to the build that last synced.)

## Changing the default of a synced field

Changing a default in the code alone is not enough. Write a migration too.

- **A built-in action or a default provider** syncs a field only where it
  differs from this build's default. With a new default and no migration, the
  old default that every stored config holds differs from it, reads as the
  user's choice, and goes up from every device that updates. Each device that
  takes it then keeps it as the user's, and never gets the new default. A
  migration that moves a stored old default to the new one makes it the
  default here, and nothing goes up.
- **A record the user made**, whose field has a schema default: where the
  cloud's record has no value for the field, it reads as the new default (see
  "Adding a field to a synced record"), so a stored old default differs from
  it and goes up. The same migration moves it. As that replaces a value, it
  also needs a read conversion with `releasedAt`, or the old default the
  cloud's records hold would read as a change.

## Moving providers off a removed model

A migration that moves providers off a model the provider shut down (like
`v137-to-v138`) registers a read conversion for the `model` field, as any
replaced value does: the new model goes by the old one and the provider's
type, which never changes.

The same migration drops the `providerOptions` that "apply recommended" saved
for the removed model. That part cannot be a read conversion: whether a
provider's options are dropped depends on its model before the migration,
another field that can change. So the drop goes up as an unset, from the
first device that updates.

This is known, and accepted. With no options saved, a request uses the
recommendation for the model it goes to, so what each device sends hardly
changes. The test that a device migrating the value pushes nothing covers
the `model` field only.

## Checklist

- Does the migration change anything under `selectionToolbar.customActions`,
  `selectionToolbar.builtInActions` or `providersConfig` (other than
  `apiKey` / `headers`)?
  - No: nothing to do here.
  - Yes: add the read conversion, with or without `releasedAt`, and a test
    in `src/utils/config-sync/__tests__/scenarios.test.ts` that a device
    migrating the value pushes nothing (see "does not push what a migration
    changed"). For a model taken off the list, the test covers the `model`
    field (see "Moving providers off a removed model").
- Does it decide from API keys, or anything else only this device has?
  Then it should not be a migration.
- Does it add a field to a synced record? Give the field a schema default,
  and do not work out a value for each record (see "Adding a field to a
  synced record").
- Does it add a default provider? Add it at its defaults; the engine keeps
  another device's deletion of it (see "Adding a default provider").
- Does the change give a synced field a new default? Add the migration that
  moves the stored old default (see "Changing the default of a synced
  field").
- A new kind of value that older builds would misread (not just a new field,
  which older builds keep as it is) needs two things together:
  `CONFIG_SYNC_FORMAT` raised in `src/utils/config-sync/constants.ts`, and
  the record kind's `minFormatOf` (`RecordKind` in
  `src/utils/config-sync/format.ts`) returning the new format for such a
  value. A push then marks the field with `minFormat`, and older builds lock
  the record ("Available after update") instead of misreading it. Once such a
  build is updated, the record lands from the cloud's copy before anything
  that device holds of it counts as a change. Raising the constant alone
  changes nothing for older builds: they land the value as before, and
  misread it.
  - The mark goes by field, from the value at each push. A field put back to
    a value older builds read goes without it, and the record unlocks for
    them by itself.
  - For example, a new Liquid tag `{% audio %}` in an AI action's `layout`
    passes an older build's check (any string does) but renders wrong there.
    Raise `CONFIG_SYNC_FORMAT` to 2, and have the AI action kind's
    `minFormatOf` return 2 for a `layout` that uses the tag.

## Two rules of the contract the engine follows

The contract (`@read-frog/api-contract`, `schemas/config-sync.ts`) says how a
device must sync. Two of its rules are worth knowing here:

- A record that a full pull has in neither of its lists was lost by the
  cloud, not deleted: the device drops its base, deletes nothing, and pushes
  the record whole (`configSyncPullOutputSchema`). A record locked for a newer
  format keeps its base.
- A record the device makes again after taking its deletion has the marker's
  `deletedAt` as the base time of every field, so a change to it always goes
  with a later time (`editedAt` in `configSyncFieldSetSchema`).
