import type { ActionDefinition, ChatActionVersion } from "./action-version"
import type { Config } from "@/types/config/config"
import type {
  SelectionToolbarCustomAction,
  SelectionToolbarCustomActionNotebaseConnection,
} from "@/types/config/selection-toolbar"
import {
  findSelectionToolbarAction,
  removeCustomAction,
  replaceSelectionToolbarAction,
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

type NotebaseConnection = SelectionToolbarCustomActionNotebaseConnection | undefined

/** The action with another definition. A part that is gone takes its Notebase link and its sample along. */
function withDefinition(
  action: SelectionToolbarCustomAction,
  { layout, ...definition }: ActionDefinition,
  targetCode: Config["language"]["targetCode"],
): SelectionToolbarCustomAction {
  const next = sanitizeSelectionToolbarCustomAction({ ...action, ...definition, layout })
  return {
    ...next,
    sampleData: syncLayoutSampleData(next.sampleData, next.outputSchema, targetCode),
  }
}

/**
 * The connection with what `earlier` had for the same notebook that it no
 * longer has. A part both have keeps the link it has now
 * (`sanitizeCustomActionNotebaseConnection`).
 */
function withEarlierLinks(
  connection: NonNullable<NotebaseConnection>,
  earlier: NotebaseConnection,
): NonNullable<NotebaseConnection> {
  if (earlier?.notebaseId !== connection.notebaseId) return connection
  return {
    ...connection,
    mappings: [...connection.mappings, ...earlier.mappings],
    skippedFieldIds: [...(connection.skippedFieldIds ?? []), ...(earlier.skippedFieldIds ?? [])],
  }
}

/**
 * Puts the action `toId` where `fromId` is: beside it on the toolbar and
 * pinned like it, picked wherever the settings pick that one, and with the
 * reasoning levels that one runs at.
 */
function takePlace(config: Config, fromId: string, toId: string): Partial<Config> {
  const pick = (id: string) => (id === fromId ? toId : id)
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
      wordLookupActionId: pick(videoSubtitles.wordLookupActionId),
    },
    difficultWords: { ...difficultWords, lookupActionId: pick(difficultWords.lookupActionId) },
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
 */
function withOriginalBack(config: Config, version: ChatActionVersion): Partial<Config> {
  const { selectionToolbar } = config
  const original = findSelectionToolbarAction(selectionToolbar, version.replaces!)!
  const copy = findSelectionToolbarAction(selectionToolbar, version.action.id)!
  const restored = sanitizeSelectionToolbarCustomAction({
    ...original,
    enabled: version.from?.enabled !== false,
    providerId: copy.providerId,
    shortcut: copy.shortcut || original.shortcut,
    notebaseConnection: copy.notebaseConnection
      ? withEarlierLinks(copy.notebaseConnection, original.notebaseConnection)
      : original.notebaseConnection,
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
    return {
      selectionToolbar: replaceSelectionToolbarAction(selectionToolbar, {
        ...withDefinition(current, version.action, language.targetCode),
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
 * what it was a version of, with the links a removed part had to its Notebase.
 * A new action is gone, and a copy gives Read Frog's own its place back. None
 * of the settings change when the action is no longer this version.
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
        {
          ...current,
          enabled: from.enabled === false ? false : current.enabled,
          notebaseConnection:
            current.notebaseConnection &&
            withEarlierLinks(current.notebaseConnection, from.notebaseConnection),
          sampleData: current.sampleData && {
            ...current.sampleData,
            values: { ...from.sampleData?.values, ...current.sampleData.values },
          },
        },
        toActionDefinition(from),
        language.targetCode,
      ),
    ),
  }
}
