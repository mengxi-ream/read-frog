import type { ActionDefinition, ChatActionVersion } from "./action-version"
import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import {
  findSelectionToolbarAction,
  removeCustomAction,
  replaceSelectionToolbarAction,
  resolveDifficultWordLookupAction,
  resolveWordLookupAction,
} from "@/utils/custom-actions"
import { syncLayoutSampleData } from "@/utils/layout-host/sample"
import { sanitizeSelectionToolbarCustomAction } from "@/utils/notebase/connection"
import {
  getSelectionToolbarItems,
  reorderSelectionToolbarItems,
} from "@/utils/selection-toolbar-items"
import { actionVersionState, toActionDefinition } from "./action-version"

// Saving a version of an AI action from its card, and undoing that. Both are
// for `writeConfigAtom`, which runs them on the settings as they are when it
// writes: each checks how the version stands there, and changes nothing when
// that is no longer what the card showed.

const hasPart = ({ outputSchema }: Pick<ActionDefinition, "outputSchema">, partId: string) =>
  outputSchema.some((field) => field.id === partId)

/**
 * What the user has set for the action's parts, its Notebase links and its
 * sample, with what the parts that come back in `outputSchema` had. That is
 * from the newest with the part of `earlier`, the action as the settings had it
 * each time a version of it was made: what the user changed for the part after
 * that is not known. One the action still has keeps what they have set since.
 */
function withPartsBack(
  action: SelectionToolbarCustomAction,
  outputSchema: ActionDefinition["outputSchema"],
  earlier: readonly SelectionToolbarCustomAction[],
): Pick<SelectionToolbarCustomAction, "notebaseConnection" | "sampleData"> {
  const { notebaseConnection: connection, sampleData } = action
  const back = outputSchema.flatMap(({ id }) => {
    const had = hasPart(action, id) ? undefined : earlier.find((one) => hasPart(one, id))
    return had ? [{ id, had }] : []
  })
  const links = back.flatMap(({ id, had: { notebaseConnection: link } }) =>
    link && link.notebaseId === connection?.notebaseId ? [{ id, link }] : [],
  )
  const samples = back.flatMap(({ id, had }) => {
    const sample = had.sampleData?.values[id]
    return sample === undefined ? [] : [[id, sample] as const]
  })
  return {
    notebaseConnection: connection && {
      ...connection,
      mappings: [
        ...connection.mappings,
        ...links.flatMap(({ id, link }) =>
          link.mappings.filter((mapping) => mapping.localFieldId === id),
        ),
      ],
      skippedFieldIds: [
        ...(connection.skippedFieldIds ?? []),
        ...links.flatMap(({ id, link }) => (link.skippedFieldIds?.includes(id) ? [id] : [])),
      ],
    },
    sampleData: sampleData && {
      ...sampleData,
      values: { ...sampleData.values, ...Object.fromEntries(samples) },
    },
  }
}

/**
 * The action with another definition. A part that is gone takes its Notebase
 * link and its sample along; one that comes back has them as they are known
 * (`withPartsBack`).
 */
function withDefinition(
  action: SelectionToolbarCustomAction,
  { layout, ...definition }: ActionDefinition,
  targetCode: Config["language"]["targetCode"],
  earlier: readonly SelectionToolbarCustomAction[] = [],
): SelectionToolbarCustomAction {
  const next = sanitizeSelectionToolbarCustomAction({
    ...action,
    ...withPartsBack(action, definition.outputSchema, earlier),
    ...definition,
    layout,
  })
  return {
    ...next,
    sampleData: syncLayoutSampleData(next.sampleData, next.outputSchema, targetCode),
  }
}

/**
 * Puts the action `toId` where `fromId` is: beside it on the toolbar and
 * pinned like it, picked wherever the settings pick that one, and with the
 * reasoning levels that one runs at.
 */
function takePlace(config: Config, fromId: string, toId: string): Partial<Config> {
  // `runs` is the action a pick comes down to: for one that is off or gone, the Dictionary.
  const pick = (id: string, runs?: SelectionToolbarCustomAction) =>
    id === fromId || runs?.id === fromId ? toId : id
  const { selectionToolbar, videoSubtitles, difficultWords, builtInAi } = config
  const items = getSelectionToolbarItems(config)
  const order = items.map((item) => item.id).filter((id) => id !== toId)
  const unpinned = items.filter((item) => !item.pinned).map((item) => item.id)
  return {
    selectionToolbar: {
      ...reorderSelectionToolbarItems(
        selectionToolbar,
        order.flatMap((id) => (id === fromId ? [toId, id] : [id])),
      ),
      unpinned: unpinned
        .filter((id) => id !== toId)
        .flatMap((id) => (id === fromId ? [toId, id] : [id])),
      noteSuggestion: {
        ...selectionToolbar.noteSuggestion,
        actionId: pick(selectionToolbar.noteSuggestion.actionId),
      },
    },
    videoSubtitles: {
      ...videoSubtitles,
      wordLookupActionId: pick(videoSubtitles.wordLookupActionId, resolveWordLookupAction(config)),
    },
    difficultWords: {
      ...difficultWords,
      lookupActionId: pick(difficultWords.lookupActionId, resolveDifficultWordLookupAction(config)),
    },
    builtInAi: {
      models: Object.fromEntries(
        Object.entries(builtInAi.models).map(([model, settings]) => {
          const level = settings.reasoning?.[fromId]
          return [
            model,
            level === undefined
              ? settings
              : { ...settings, reasoning: { ...settings.reasoning, [toId]: level } },
          ]
        }),
      ),
    },
  }
}

/** The first version of the user's copy of Read Frog's own action, in the place that one has. */
function withCopyAdded(config: Config, version: ChatActionVersion): Partial<Config> {
  const { selectionToolbar, language } = config
  const original = findSelectionToolbarAction(selectionToolbar, version.replaces!)!
  const copy = withDefinition(
    {
      ...original,
      enabled: true,
      // The key of one that is off is not in use, or another copy has it.
      shortcut: original.enabled === false ? undefined : original.shortcut,
    },
    version.action,
    language.targetCode,
  )
  const added = {
    ...selectionToolbar,
    customActions: [...selectionToolbar.customActions, copy],
  }
  return takePlace(
    {
      ...config,
      selectionToolbar: replaceSelectionToolbarAction(added, {
        ...original,
        enabled: false,
        ...(copy.shortcut && { shortcut: "" }),
      }),
    },
    original.id,
    copy.id,
  )
}

/**
 * Read Frog's own action back in the place its copy has, with the AI, the key
 * and the ways to save the user has set for the copy since.
 *
 * Its Notebase link is the copy's. A copy without one had it taken away by the
 * user, and so has the original. Unless there was none to take, as far as is
 * kept: the original had no link when Chat wrote the version (`version.from`;
 * how it was when the copy was saved is not kept). One it has now it got
 * since, as it can while off: a layout that follows it saves through it, and
 * the dialog that makes its Notebase links it. That one stays.
 */
function withOriginalBack(config: Config, version: ChatActionVersion): Partial<Config> {
  const { selectionToolbar } = config
  const original = findSelectionToolbarAction(selectionToolbar, version.replaces!)!
  const copy = findSelectionToolbarAction(selectionToolbar, version.action.id)!
  const linkedSince = version.from?.notebaseConnection ? undefined : original.notebaseConnection
  const restored = sanitizeSelectionToolbarCustomAction({
    ...original,
    enabled: version.from?.enabled !== false,
    providerId: copy.providerId,
    shortcut: copy.shortcut || original.shortcut,
    notebaseConnection:
      withPartsBack(copy, original.outputSchema, [original]).notebaseConnection ?? linkedSince,
    saveDestination: copy.saveDestination ?? original.saveDestination,
    anki: copy.anki ?? original.anki,
    maimemo: copy.maimemo ?? original.maimemo,
  })
  const placed = takePlace(
    {
      ...config,
      selectionToolbar: replaceSelectionToolbarAction(selectionToolbar, restored),
    },
    copy.id,
    original.id,
  )
  return { ...placed, selectionToolbar: removeCustomAction(placed.selectionToolbar!, copy.id) }
}

/**
 * The settings with the version saved, for the card's Save to toolbar: the
 * action is on from then, whatever it was. None of the settings change when
 * the version cannot be saved any more (`actionVersionState`).
 */
export function withVersionSaved(
  config: Config,
  version: ChatActionVersion,
  versionsInChat: readonly ChatActionVersion[],
): Partial<Config> {
  const { selectionToolbar, language } = config
  if (actionVersionState(selectionToolbar, version, versionsInChat) !== "open") return {}
  const current = findSelectionToolbarAction(selectionToolbar, version.action.id)
  if (current) {
    const earlier = versionsInChat
      .filter(({ action }) => action.id === current.id)
      .flatMap(({ from }) => from ?? [])
      .toReversed()
    return {
      selectionToolbar: replaceSelectionToolbarAction(selectionToolbar, {
        ...withDefinition(current, version.action, language.targetCode, earlier),
        enabled: true,
      }),
    }
  }
  if (version.replaces) return withCopyAdded(config, version)
  const added = withDefinition(
    { ...version.action, providerId: version.providerId, enabled: true },
    version.action,
    language.targetCode,
  )
  return {
    selectionToolbar: {
      ...selectionToolbar,
      customActions: [...selectionToolbar.customActions, added],
    },
  }
}

/**
 * The settings with the version taken back, for the card's Undo: the action is
 * what it was a version of, and a part it had removed has the link to the
 * Notebase it had then. An action that came with the version is gone again: a
 * new one, or a copy, which gives Read Frog's own its place back. None of the
 * settings change when the action is no longer this version.
 */
export function withVersionUndone(config: Config, version: ChatActionVersion): Partial<Config> {
  const { selectionToolbar, language } = config
  if (actionVersionState(selectionToolbar, version, []) !== "saved") return {}
  const { action, from, replaces } = version
  if (!from) return { selectionToolbar: removeCustomAction(selectionToolbar, action.id) }
  if (from.id === replaces) return withOriginalBack(config, version)

  const current = findSelectionToolbarAction(selectionToolbar, action.id)!
  return {
    selectionToolbar: replaceSelectionToolbarAction(
      selectionToolbar,
      withDefinition(
        { ...current, enabled: from.enabled === false ? false : current.enabled },
        toActionDefinition(from),
        language.targetCode,
        [from],
      ),
    ),
  }
}
