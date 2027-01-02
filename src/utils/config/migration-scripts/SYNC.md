# Migrations and cloud sync

Cloud sync (`src/utils/config-sync/`) keeps most of the config in step between
a user's browsers, through the cloud:

- the AI actions (`selectionToolbar.customActions`),
- the built-in actions' settings (`selectionToolbar.builtInActions`),
- the providers (`providersConfig`), except their API keys and headers,
- the custom translation prompts, the page's and the subtitles'
  (`customPromptsConfig.patterns`),
- the user's site rules (`siteRules.userRules`),
- what the user set for a Built-in AI model (`builtInAi.models`),
- the settings, one record each (`src/utils/config-sync/settings.ts`).

What stays on the device: API keys and headers, an action's sample data, the
account a Notebase connection was made with, the Beta switches
(`betaExperience`), and where things were dragged to on this screen
(`floatingButton.position` and `side`, `sideContent.width`,
`videoSubtitles.position`). A test names them, and fails for a part of the
config that is neither synced nor named there.

The rule for every migration that touches the synced parts: **upgrading the
extension never writes anything to the cloud.** A device on the new version and
one still on the old version read the same records; only what the user changes
goes up.

A change the user makes is noted as it is made, whatever the switch in the
options page says: with the switch off it is noted all the same, with its
time, and goes up once the switch is on again. The builds that kept cloud
sync in the beta (`betaExperience.cloudSync`, "the Beta" below) noted a
change only with the Beta on. What a device changed there with the Beta off
is counted at the first start after the update, as when the Beta went on
(`notesEveryChange` in the sync state; see "Known limits"). An edit of a
record held back for a newer build is the exception: what of it goes up, and
when the pages allow the edit at all, is under "A value a build cannot store
waits for the update" there.

## The settings

A setting is a record of kind `setting`. Its id is the setting's path in the
config when it was first synced (`pageTranslation.page.range`), and its one
field, `value`, holds the value itself. A list is one value: the later change
replaces the whole list.

### A setting's id never changes

The cloud keeps a record under its id for good, and every build that ever
synced the setting reads that id.

- **Moving or renaming a setting in the config** keeps its id. Give it its new
  place in `settings.ts`: `at("the.old.id", { path: ["the", "new", "place"] })`.
- **A language tag or a subtitles platform that is renamed** keeps the id it
  had too. The per-language voices and the per-platform modes are listed from
  the language table and the platform list: list the renamed one on its own,
  with the old id and the new path.
- **An id is never given to another setting**, even after the first one is
  gone. For a setting taken out of the config, take it out of `settings.ts` and
  move its id to `RETIRED_SETTING_IDS` in
  `src/utils/config-sync/__tests__/setting-ids.ts`.

`setting-ids.ts` lists every id. A test fails when one is missing from the
build, or when the build has one the list lacks.

### Adding a setting

1. Give it a default in the schema (a UI context can load before the
   migration runs).
2. List it in `settings.ts`, or name it in the test as staying on the device
   (`settings.test.ts`). A test fails until it is one or the other.
3. Give it its default in `SETTING_DEFAULTS`
   (`src/utils/config-sync/setting-defaults.ts`). A test fails until it is
   there.

Nothing goes up with the update: the default is a value nobody chose. A build
that does not have the setting leaves the cloud's record alone, and takes its
value once it is updated.

### Changing a setting's default, or what existing users hold

A device that never synced a setting sends its value only when a user must
have chosen it. `SETTING_DEFAULTS` lists, for each setting, every value a
device may hold though nobody chose it.

- **A new default**: add it at the end of the setting's list, and keep the
  values before it. Installs made before the change still hold them. A test
  fails while the last value is not the default in the code. No migration is
  needed for sync.
- **A migration that gives existing users a value** (subtitles off for those
  who had them off before the platforms, say): add that value to the list
  too. Left out, every device that held it would send it as its user's choice
  at its first sync.
- **A setting whose start goes by the device** (the target language, which the
  website's guide sets; the provider a feature starts on) has a rule of its
  own in `isUnchosenSetting`. Extend the rule when a new start is added.
- **A new built-in action, or a new button of the selection toolbar's own**:
  a parse gives its id a place in every stored `selectionToolbar.order`: a
  built-in action after the item before it in the default order, a button at
  the end. List that order (the old one with the new id placed so) as one the
  toolbar's order has started with, beside the order a new install starts
  with when that is another. A test fails when the toolbar's
  items change. The migration leaves the order alone, and gives the action
  the state a new install has: a value it took from another field would go
  up as the user's.

### A value older builds must not misread

A setting has no "Available after update" state: the pages hold nothing back
for one. So do not mark a setting's value with `minFormat` (see the checklist):
the user could still change the setting on the older build, and the cloud's
value would replace that change after the update. Give the new meaning a new
setting id, or a new field, instead. A value an older build's schema simply
refuses needs nothing: that build keeps what it has, sends nothing for it, and
takes the cloud's value once it is updated. A change the user makes to the
setting on that build meanwhile goes up like any other, and the later change
wins. Only one made with the Beta off stays on that device, and the cloud's
value replaces it after the update.

The same goes for the custom prompts, the site rules and the Built-in AI
models' settings, field by field. A record is held back whole for one field
that build cannot store; of what the user changes in it there, the fields
changed go up, and the rest of it waits for the cloud's copy to land: after
the update, or once that field holds a value that build can store, changed
there or on another device.

### A setting that names something the config must hold

The prompt in use (`customPromptsConfig.promptId`) has to name a prompt that is
there, or the schema refuses the config. While the cloud's value names one that
is not here, the device uses the default prompt (`orElse` in `settings.ts`),
until the user picks another one there. The pick goes up like any change, one
made with the Beta off too: the device no longer holding the default prompt
tells of it (`heldBackFields`). A new setting of that sort needs the same. A
setting the schema lets name anything (an action, a provider) lands as it is.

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
   - Leave it out too for a value that no longer works (a model the provider
     shut down), which must move whenever it was written. With `releasedAt`,
     a build from before the migration that writes it later (its user's pick,
     or a first sync after a later change) sends it dated after
     `releasedAt`, and updated devices take it back. See "Changing the
     default of a synced field", 2.
   - Set `releasedAt` when the migration replaces a choice that still works. A value last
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
     has it (`{ id, data, fieldTimes }`, every field as written). Of a
     built-in action or a default provider, the cloud keeps only what differs
     from the defaults, so `data` has this build's defaults under the cloud's
     values: a default provider's type is there too. A
     conversion may go by the record's id, by a provider's `provider` type,
     and by the old value. No user changes a provider's type, but a migration
     may have (see "Changing a provider's type"). Not by another field that
     can change: another device can change that field and leave this one
     alone, and the same value would then read two ways.
   - For a setting, the kind is `setting`, the field is `value`, and the
     conversion goes by the record's id, which is the setting's.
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

   Only where nothing at run time can decide may a migration do it, and then
   its read conversion names it (`deviceMigration`): every device reads the
   cloud's value as it is, and at the first count of the changes after the
   update, a value that differs from the cloud's only as the migration would
   have made it is taken for the migration's, and the cloud's value lands
   instead of going up. A value that differs after that count is the user's,
   counted like any other (see "Known limits" for one the user made before
   it). `v154-to-v155` is one: a stored "panel" for the
   frog's click is either an old default or a new install's, which nothing
   tells apart, and it became "translate" where the side panel's beta, which
   stays on the device, was off. Scenario tests cover it ("the click on the
   frog"): the device that migrates changing something after the user's pick
   elsewhere and before it, and the user picking "translate" there later with
   the Beta off.

## Adding a field to a synced record

Give the field a default in the schema, or leave it optional with no
default. In a custom prompt, a site rule or a Built-in AI model's settings,
leave it optional with no default: those kinds read a record as the cloud has
it (no `missingValue`), so a default added to a record that came without the
field would go up from every updated device, or keep the record from
landing. A test fails for a default there. No read conversion is needed, and
no new sync format. Older builds keep a field they do not know as it is.

A provider syncs every field of its schema but its API key and headers. The
fields the other records sync are listed by hand, and a field left out never
syncs, and a landing from the cloud drops it on this device. A test fails
until a new field is listed:

- an action: `AI_ACTION_FIELDS` and `BUILT_IN_ACTION_FIELDS` in
  `config-sync/format.ts`;
- a custom prompt, a site rule, a Built-in AI model's settings: in
  `config-sync/item-kinds.ts`. A site rule's key may hold a dot, which a field
  name may not: `SITE_RULE_FIELDS` gives each key its field name. A field name
  stays as it is when its key is renamed.

The sync engine makes sure of two things:

- **The update writes nothing of the field to the cloud.** A record the cloud
  has without the field reads, on the new build, as the schema's default (as
  having no value, with no default), the same as what the device has.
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

## Adding a kind of record

A build that is the first on a device to sync a kind merges it as a device
that never synced does (`takeUpNewKinds`): what the user set here goes up
dated when they last changed a synced part, and the cloud keeps the later
value of each field. The config is kept in the backups once, when the kind is
first counted, which is before anything of it lands (`readForChange`). List
the kind in `RECORD_KINDS` after the kinds its records refer to: a landing
writes them in that order.

A record of the kind deleted before that first sync is no delete to the cloud.
What the build before had pulled of the kind goes with the update, as the
config was never in step with it, so the device holds no version of the
cloud's record, and a delete only takes out a record as the device last saw
it. A prompt, a site rule or a Built-in AI model's settings deleted between
the update and the first sync lands again when the cloud has one under the
same id. Deleted after that sync, it is deleted everywhere.

## Adding a default provider

A migration that puts a new default provider (a record sync knows at its
defaults, by `DEFAULT_PROVIDER_CONFIG_LIST`) into the config writes nothing
of it to the cloud: it is at its defaults, which the cloud does not keep. A
device of the newer build may have deleted it already, before this one
updated. That deletion stands: at the first sync after the update, a default
provider that this build is the first to have, and that the cloud has as
deleted, is deleted here too, rather than taken for one the user brought
back. (The sync state keeps which such records each kind had to the build
that last synced.)

Taking one out of what fresh installs start with is no change to the format:
it stays in `DEFAULT_PROVIDER_CONFIG_LIST`, which sync knows the default
providers by, and `buildDefaultProviderConfigList` leaves it out. Such an
install lacks it as an old install that never had it does, and pushes no
deletion. A landing that writes a setting or an action running on it brings
it in at its defaults (`landRecords`). Not one the cloud has a record of,
which lands as that record says, deleted or not.

## Changing the default of a synced field

For a setting, see "Changing a setting's default" above. For a field of a
record (the model of a built-in action or of a default provider, say), a new
default is a choice of who moves to it. Each of the three is written
differently, and scenario tests cover them ("a built-in action's default
model changing").

1. **Only new installs move: change the default, and write no migration.**
   Existing users stay on the old value, and with cloud sync that holds for
   the account, not the device:
   - A built-in action or a default provider syncs a field only where it
     differs from this build's default. The old default a stored config
     holds now differs from it, so it reads as the user's choice and goes up
     from the first device that updates, dated when the user last changed a
     synced part there. The account's other browsers take it, a new install
     too, and keep it until the user picks another value.
   - A new install starts on the new default when nothing in the account
     holds the old one, or while it does not sync.
   - A record the user made, whose field has a schema default, goes the same
     way: where the cloud's record has no value for the field, it reads as
     the new default (see "Adding a field to a synced record"), so a stored
     old default differs from it, goes up, and the account keeps it.
   - A setting differs: its old defaults are listed and not sent at a first
     sync, so each device keeps its own (see "Changing a setting's default").
2. **Everyone moves, as the old value is gone** (a model the provider shut
   down): write a migration that moves the stored old value, and a read
   conversion without `releasedAt`, so that the cloud's old value reads as
   the new one whenever it was written. A device that updates sends nothing,
   one not updated yet keeps the old value until it updates, and every device
   of the account ends on the new one. See "Moving providers off a removed
   model".
3. **Everyone moves, though the old value still works**: the same migration,
   with a read conversion that has `releasedAt`. A user who picks the old
   value again on an updated build keeps it, on every device. One narrow
   exception is accepted: a browser not yet updated that first syncs after
   `releasedAt`, with a change of its user's made after it, sends the old
   value dated after `releasedAt`. That reads as a choice made on the new
   build, and the account stays on the old value, as in 1.

A migration moves a value whoever set it: a user who picked the old value
themselves moves too.

## Moving providers off a removed model

A migration that moves providers off a model the provider shut down (like
`v137-to-v138`) registers a read conversion for the `model` field, without
`releasedAt`: a shut-down model must move whenever it was written. The new
model goes by the old one and the provider's type. A default provider's record
in the cloud has no type of its own, as it equals the default, but the record
the conversion gets has it (see `convert` under "What a migration that touches
a synced value must do").

The same migration drops the `providerOptions` that "apply recommended" saved
for the removed model. That part cannot be a read conversion: whether a
provider's options are dropped depends on its model before the migration,
another field that can change. So the drop goes up as an unset, from the
first device that updates.

This is known, and accepted. With no options saved, a request uses the
recommendation for the model it goes to, so what each device sends hardly
changes. The test that a device migrating the value pushes nothing covers
the `model` field only.

## Changing a provider's type

A migration that gives a provider another type (`v165-to-v166` made `tensdaq`
providers `openai-compatible` ones) writes nothing to the cloud, so the cloud's
record keeps the old type for good, whatever the user changes in it later. It
gets the new one only when an updated device sends the record whole.

- **Register a read conversion for each field the migration rewrites**: the
  type itself, and every other one (`model`, and `baseURL` where it was
  empty). None has a `releasedAt`: this build cannot read the old type.
- **A conversion sees the type the cloud has, so one provider can come as
  either.** One written later for the new type (moving `openai-compatible`
  providers off a model, say) has to take the old type too, or it misses the
  providers that were moved.
- **A field can be of the other type than the record.** The cloud merges field
  by field. An updated device changes the model of a record that is still
  `tensdaq`, so the conversion returns a value in the new form as it is. And
  a device not updated changes the model of a record an updated one has sent
  whole as `openai-compatible`, so the conversion knows an old model there by
  its value. Left alone, no build could store that record.
- **The two types must have the same fields, or the count needs work first.**
  At the first count after the update, a field is new to the build when its
  set for the record's type now (`fieldSetOf`) lacked it before. A field that
  only the new type has was in that set, though this provider could not hold
  it, so it would not count as new, and the device could send its own value
  over the cloud's. `tensdaq` and `openai-compatible` had the same fields in
  every build that synced.
- **A device not updated keeps its provider.** Where the old type takes no
  value of the new form (`use-custom-model` is on no list), it shows the
  provider as "Available after update" once an updated device changes that
  field, and goes on with what it has.

## Checklist

- Does the migration change a synced part (see the list at the top)?
  - No: nothing to do here.
  - Yes: add the read conversion, with or without `releasedAt` as 1. under
    "What a migration that touches a synced value must do" says, and a test
    in `src/utils/config-sync/__tests__/` that a device migrating the value
    pushes nothing (see "does not push what a migration changed"). For a
    model taken off the list, the test covers the `model` field (see "Moving
    providers off a removed model").
- Does it give a provider another type? See "Changing a provider's type".
- Does it decide from API keys, or anything else only this device has?
  Then it should not be a migration, unless nothing at run time can decide
  (rule 3 under "What a migration that touches a synced value must do").
- Does it add, move, rename or take out a setting, or change a default? See
  "The settings".
- Does it add a field to a synced record? Give the field a schema default
  (none in a custom prompt, a site rule or a Built-in AI model's settings:
  optional there), and do not work out a value for each record (see "Adding a
  field to a synced record").
- Does it add a default provider? Add it at its defaults; the engine keeps
  another device's deletion of it (see "Adding a default provider").
- Does the change give a field of a record a new default? Decide who moves
  to it, and write that as "Changing the default of a synced field" says: no
  migration for new installs only, a migration and its read conversion for
  everyone.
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
  - Only the AI actions, the built-in actions and the providers show
    "Available after update". For the other kinds, use a new id or a new
    field instead (see "A value older builds must not misread").
  - The mark goes by field, from the value at each push. A field put back to
    a value older builds read goes without it, and the record unlocks for
    them by itself.
  - Format 2 is for such a value: an AI action's `layout` that calls a
    function (`| call`, `| action`). It passes an older build's check (any
    string does), but that build has no functions to run. `layoutUsesCalls`
    (`src/utils/layout-calls/detect.ts`) tells one by its Liquid, without the
    parser, which is too heavy for code that every page loads. Another new
    tag or filter needs the next format, with `minFormatOf` returning that
    one for a `layout` that uses it.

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

## Known limits

These are how sync behaves today, accepted as they are.

- **A change made while nothing noted it has no time of its own.** At a
  device's first sync of a kind, and after a time with the Beta off, what the
  device holds that differs from the cloud is dated when the user last
  changed any synced part on it (`syncedPartsModifiedAt`). An old value on a
  device changed last for another reason can win over a newer one from
  elsewhere. A device that ran the build which synced only the actions and the
  providers dates the settings changed on that build too early: that build
  did not move the date for them.
- **A value that could be a default is not sent at a first sync.** The target
  language; a feature's provider while it is a Built-in AI model, Google or
  Microsoft; a voice any language starts with; a platform's subtitles mode
  "off" or "manual"; and every value `SETTING_DEFAULTS` lists. For the
  settings whose two values were both a default once
  (`pageTranslation.node.enabled`, `pageTranslation.page.range`,
  `pageTranslation.enableAIContentAware`, `floatingButton.clickAction`,
  `floatingButton.locked`, `videoSubtitles.style.translationPosition`), that
  is every value. Each device keeps what it has until the user changes the
  setting where the change is noted.
- **A device migration takes an unnoted pick of the user's for its own.** At
  the first count after the update, a value that differs from the cloud's only
  as the device migration would have made it lands the cloud's value, whoever
  made it. So with the Beta off at the update, a "translate" the user picked
  for the frog's click before that count, on a device whose side panel beta
  kept "panel", gives way to a "panel" in the cloud (`v154-to-v155`). Picking
  it again keeps it.
- **A list is replaced whole.** Two devices that each added a site to a list
  end with the later device's list. At a first sync the other device's list
  is in its backups.
- **A Built-in AI model's reasoning levels go whole.** The levels picked for
  each use of a model (`builtInAi.models[model].reasoning`) are one field, so
  two devices that each picked a level for a different use of the same model,
  before either took the other's, end with the later device's levels for that
  model. Levels on other models are not touched.
- **The website's guide sets the target language.** Its second step sends the
  site's language to the extension each time it is opened. On a browser that
  syncs, that is a change of the user's, and goes to the other devices.
- **The selection toolbar's order goes whole, from the device that changed it
  last.**
  - At a first sync, of two devices that each have an order of their own, the
    later one's stays, whichever the user arranged with more care.
  - An action a device lacks (one it could not take from the cloud) drops out
    of the order when the order changes on that device, and ends last on the
    others. A built-in action that device's build does not have drops out the
    same way; on the others it goes back after the item before it in the
    default order.
  - An order changed while the Beta was off is not sent once the device has
    counted its settings, and the next order from the cloud replaces it.
  - Actions the cloud's order does not name go after the ones it names, in
    the order each device lists them (a built-in action: after the item before
    it in the default order). Two devices can differ in those until the order
    changes on one of them.
- **The selection toolbar's "more" menu goes whole too**
  (`selectionToolbar.unpinned`). A build that does not have a built-in action
  holds a list without it. So a newer built-in action the user moved into the
  menu is back on the toolbar once a pin changes on a device with such a
  build, and stays there until it is moved into the menu again.
- **A provider comes without its API key.** A feature set to a provider on one
  device runs on the other only once the key is entered there.
- **A value a build cannot store waits for the update.** That device keeps
  what it has (the default prompt, for the prompt in use), and differs from
  the others until it is updated.
  - An AI action, a built-in action or a provider is shown as "Available
    after update" there while the switch is on, and not edited. With the
    switch off the pages let the user edit it: that edit is not
    noted, stays on that device, and the cloud's copy replaces it after the
    update.
  - Anything else can still be changed there. The fields the user changes go
    up, and win as the later change; the rest of that record waits for the
    cloud's copy to land, after the update or once it holds nothing that
    build cannot store. A change made with the Beta off is not sent, and the
    cloud's copy replaces it then; only a pick of the prompt in use counts,
    like any change made with the Beta off. (A record marked with
    `minFormat`, which these kinds must not be, sends nothing: see "A value
    older builds must not misread".)
- **A delete made between an update that adds a kind of record and the first
  sync after it does not reach the cloud.** A prompt, a site rule or a
  Built-in AI model's settings deleted then lands again when the cloud has one
  under the same id, and can be deleted again then (see "Adding a kind of
  record").
- **The order of the custom prompts and of the site rules is not synced.** An
  item from another device goes at the end of the list. Where two site rules
  that match a page set the same single-valued key (`minWords`, say), the
  later rule's value is used, so two devices that list the rules in another
  order can differ there.
