import type { LanguageTag } from "@read-frog/definitions"
import type { ChatToolEntry } from "./tools"
import type {
  BackgroundStreamStructuredObjectSerializablePayload,
  BackgroundStructuredObjectStreamSnapshot,
} from "@/types/background-stream"
import type { Config } from "@/types/config/config"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { ActionDefinition, ChatActionVersion } from "@/utils/chat/action-version"
import type { ChatPageContext, ChatToolOutput, ChatUIMessage } from "@/utils/chat/types"
import type { BuiltInActionId } from "@/utils/constants/custom-action"
import { LANGUAGE_ENGLISH_NAMES } from "@read-frog/definitions"
import { storage } from "#imports"
import { applyActionDraft, describeAction } from "@/utils/chat/action-draft"
import { CARD_PLACES, describeCard, partsNotShown } from "@/utils/chat/action-look"
import {
  actionVersionBase,
  actionVersionChanges,
  actionVersionState,
  isSameDefinition,
  toActionDefinition,
} from "@/utils/chat/action-version"
import { actionSubjectText, cardAnswerText } from "@/utils/chat/card"
import { clipSelection } from "@/utils/chat/page-context"
import { CONFIG_SYNC_LOCKED_ITEM, isLockedAction } from "@/utils/config-sync/locked"
import { getLocalConfig } from "@/utils/config/storage"
import {
  CURATED_ICON_OPTIONS,
  getSelectionToolbarCustomActionTokenCellText,
  isBuiltInActionId,
  SELECTION_TOOLBAR_CUSTOM_ACTION_TOKENS,
  withSelectionOutputValues,
} from "@/utils/constants/custom-action"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { truncateContextTextForCustomAction } from "@/utils/custom-action-prompt"
import { buildCustomActionExecutionRequest } from "@/utils/custom-action-request"
import { findSelectionToolbarAction, getSelectionToolbarActions } from "@/utils/custom-actions"
import { truncateWebPageContent } from "@/utils/host/translate/webpage-content"
import { i18n } from "@/utils/i18n"
import { createLayoutSampleData } from "@/utils/layout-host/sample"
import { getDictionarySlots, isAnnotationField } from "@/utils/layout-host/slots"
import { getUniqueName } from "@/utils/name"
import {
  DEFAULT_BUILT_IN_AI_PROVIDER_ID,
  isUsableProviderRef,
  resolveProviderRefForCapability,
} from "@/utils/providers/provider-registry"
import { BackgroundStreamError, runStructuredObjectStreamInBackground } from "../background-stream"

export const READ_ACTIONS_TOOL = "read_actions"
export const DRAFT_ACTION_TOOL = "draft_action"

/** The most versions one answer makes: each is a run of the action. */
export const MAX_VERSIONS_PER_TURN = 3

type RunAction = (
  payload: Omit<BackgroundStreamStructuredObjectSerializablePayload, "requestId">,
  signal: AbortSignal | undefined,
) => Promise<BackgroundStructuredObjectStreamSnapshot>

export interface ActionToolsContext {
  /** The conversation as the turn has it, the answer it is writing included. */
  conversation: () => readonly ChatUIMessage[]
  /** The text of the page the message came with, for an action that reads it; "" for none. */
  readPageText: () => Promise<string>
  /** Asks the action's own AI. Tests put their own in its place. */
  runAction?: RunAction
}

const runActionInBackground: RunAction = async (payload, signal) =>
  await runStructuredObjectStreamInBackground(
    { ...payload, requestId: getRandomUUID() },
    { signal },
  )

const failed = (text: string, extra: Partial<ChatToolOutput> = {}): ChatToolOutput => ({
  text,
  isError: true,
  ...extra,
})

type Part = ChatUIMessage["parts"][number]

/** The version a call made, if the part is one that did. */
const versionIn = (part: Part): ChatActionVersion | undefined =>
  part.type === "dynamic-tool" && part.state === "output-available"
    ? (part.output as ChatToolOutput).version
    : undefined

/** An action as it stands in the chat: its last version there, or as the settings have it. */
interface ActionInChat {
  definition: ActionDefinition
  /** The action in the settings; none for a new one that is not saved. */
  saved?: SelectionToolbarCustomAction
  /** The version it stands at, when that is not what the settings have. */
  version?: ChatActionVersion
  /** Read Frog's own action that this is this chat's copy of, saved or not. */
  copyOf?: BuiltInActionId
  /** Whether the user left its last version aside, for what the settings have now. */
  leftAside?: boolean
}

function actionsInChat(
  selectionToolbar: Config["selectionToolbar"],
  versions: readonly ChatActionVersion[],
): ActionInChat[] {
  const saved = getSelectionToolbarActions(selectionToolbar)
  const last = [...new Map(versions.map((version) => [version.action.id, version])).values()]
  const isSaved = ({ action }: ChatActionVersion) => saved.some(({ id }) => id === action.id)
  // An action stands at its last version while the settings are as that one was made from. Once
  // the user has saved another version, taken one back or edited the action, it stands at that.
  const standsAt = (version: ChatActionVersion): Pick<ActionInChat, "version" | "leftAside"> => {
    const state = actionVersionState(selectionToolbar, version, versions)
    if (state === "saved" || state === "unchanged") return {}
    const now = actionVersionBase(selectionToolbar, version, state)
    return state === "open" && (!now || isSameDefinition(now, version.from))
      ? { version }
      : { leftAside: true }
  }
  return [
    ...saved.map((action): ActionInChat => {
      const own = last.find((version) => version.action.id === action.id)
      // A copy that is not saved yet is what its original stands at.
      const lastOf = own ?? last.find((copy) => copy.replaces === action.id && !isSaved(copy))
      if (!lastOf) return { definition: toActionDefinition(action), saved: action }
      const { version, leftAside } = standsAt(lastOf)
      return {
        definition: version?.action ?? toActionDefinition(action),
        saved: action,
        version,
        copyOf: lastOf.replaces,
        leftAside,
      }
    }),
    ...last
      .filter((version) => !version.replaces && !isSaved(version))
      .flatMap((made): ActionInChat[] => {
        const { version } = standsAt(made)
        return version ? [{ definition: version.action, version }] : []
      }),
  ]
}

/** How the action has been in the chat, newest first: its versions, and what the settings had. */
function historyInChat(
  actionId: string,
  versions: readonly ChatActionVersion[],
): ActionDefinition[] {
  const history: ActionDefinition[] = []
  for (const { action, from } of versions) {
    if (action.id !== actionId) continue
    if (from && !history.some((before) => isSameDefinition(before, from))) history.push(from)
    history.push(action)
  }
  return history.toReversed()
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The actions this conversation is about, by id: those whose cards the user ran, or opened it for. */
function subjectActionIds(messages: readonly ChatUIMessage[]): ReadonlySet<string> {
  return new Set(
    messages.flatMap((message) =>
      message.parts.flatMap((part) => {
        if (part.type === "data-action" && part.data.kind === "change") return part.data.actionId
        return part.type === "data-cardRun" && part.data.source.kind === "action"
          ? part.data.source.actionId
          : []
      }),
    ),
  )
}

/**
 * The action the model names, by its id or its name. Two may share a name, as
 * a copy of Read Frog's own does with the one it took the place of, which is
 * off: one that is on is meant, and of those the one the user ran in this chat.
 * By its id, an original is its copy once this chat has saved one.
 */
function findAction(
  actions: readonly ActionInChat[],
  named: string,
  messages: readonly ChatUIMessage[],
): ActionInChat | undefined {
  const idOf = ({ saved, definition }: ActionInChat) => saved?.id ?? definition.id
  const byId =
    actions.find((action) => action.copyOf === named) ??
    actions.find((action) => idOf(action) === named || action.definition.id === named)
  if (byId) return byId
  const matches = actions.filter(
    ({ definition, saved }) =>
      sameName(definition.name, named) || (saved !== undefined && sameName(saved.name, named)),
  )
  const on = matches.filter(({ saved }) => saved?.enabled !== false)
  const candidates = on.length > 0 ? on : matches
  const subjects = subjectActionIds(messages)
  return candidates.find((action) => subjects.has(idOf(action))) ?? candidates[0]
}

function listActions(actions: readonly ActionInChat[], locked: ReadonlySet<string>): string {
  const lines = actions.map(({ definition, saved, version }) => {
    const notes = [
      !saved
        ? "a new one from this chat, not saved"
        : isBuiltInActionId(saved.id)
          ? "Read Frog's own"
          : "the user's own",
      saved?.enabled === false && "turned off",
      saved && version && "changed in this chat, not saved",
      saved && isLockedAction(locked, saved.id) && "needs a newer Read Frog, cannot be changed",
    ].filter((note) => typeof note === "string")
    const parts = definition.outputSchema.map((field) => field.name).join(", ")
    return `- ${JSON.stringify(definition.name)} (id ${saved?.id ?? definition.id}; ${notes.join("; ")}): ${parts}`
  })
  return `The user's AI actions, each with the parts of its answer:\n${lines.join("\n")}`
}

/**
 * The page the user was on last, and the last text there is to try the action
 * on: one they selected, or the one its last version was tried on, which the
 * next is then compared with.
 */
function lastContext(messages: readonly ChatUIMessage[], actionId: string) {
  let selection: string | undefined
  let paragraph: string | undefined
  let page: ChatPageContext | undefined
  for (const part of messages.flatMap((message) => message.parts)) {
    const version = versionIn(part)
    if (part.type === "data-page") {
      page = part.data
    } else if (part.type === "data-selection" && part.data.text.trim()) {
      selection = part.data.text
      paragraph = part.data.paragraph
    } else if (version?.action.id === actionId) {
      selection = version.example.selection
    }
  }
  return { selection, paragraph, page }
}

/**
 * The text the action's preview on the options page shows, for a chat opened
 * there, where nothing is selected: the user has its answer beside the panel.
 */
function previewExample(
  saved: SelectionToolbarCustomAction | undefined,
  definition: ActionDefinition,
  targetCode: LanguageTag,
) {
  const { selection, values } =
    saved?.sampleData ?? createLayoutSampleData(definition.outputSchema, targetCode)
  const sentence = getDictionarySlots(definition.outputSchema).context
  return { selection, paragraph: sentence && values[sentence.id] }
}

function describeChanges(version: ChatActionVersion): string {
  const clip = (value: string | undefined) => {
    const line = (value ?? "").replaceAll(/\s+/g, " ").trim()
    return line.length > 300 ? `${line.slice(0, 300)}…` : line
  }
  const changes = actionVersionChanges(version.action, version.from).map(
    ({ kind, what, part, before, after }) => {
      const name = part === undefined ? what : `part ${JSON.stringify(part)}`
      if (kind === "added") return `- ${name}: added`
      if (kind === "removed") return `- ${name}: removed`
      const lines = [
        clip(before) && `took out ${JSON.stringify(clip(before))}`,
        clip(after) && `put in ${JSON.stringify(clip(after))}`,
      ].filter(Boolean)
      return `- ${name}: ${lines.length > 0 ? lines.join(", ") : "changed"}`
    },
  )
  return changes.join("\n")
}

/** Told of an action the user left the last version of aside (`ActionInChat`). */
const LEFT_ASIDE =
  "The user passed over your last version: they saved another one, took one back or changed the action themselves. This is the action as they have it now, without what only your last version had. Leave that out, also when they asked for it before."

const TOKENS = SELECTION_TOOLBAR_CUSTOM_ACTION_TOKENS.map(
  getSelectionToolbarCustomActionTokenCellText,
).join(", ")

const READ_ACTIONS_DESCRIPTION =
  "Read the user's AI actions. An AI action is a button on Read Frog's selection toolbar: it sends the text the user selects to an AI of its own, with instructions, and shows the answer in named parts on a card. Without `action`, lists them all. With it, gives that one whole, as it stands in this chat: its instructions, the parts of its answer and its look. Read an action before you change it."

const DRAFT_ACTION_DESCRIPTION = `Make a version of an AI action, changed or new, and try it once on the user's text. The panel shows the user the card it gives, what changed, and a button that saves it: nothing is saved until they press it, and you cannot press it for them. So make the version straight away, without asking first.

To change an action, pass \`action\` and only what changes: everything you leave out stays as it is, and a later version starts from the last one, saved or not. When the user turns the last one down, pass \`start_over\` as well: alone to put the action back as it was, or with what they want instead. For a new action, leave out \`action\` and pass \`name\`, \`icon\`, \`instructions\` and \`parts\`.

The action's AI is given the instructions and each part's description, never this chat, and it runs on any text the user selects later.
- Change what the user asked for, and leave every other rule, part and length as it is.
- When the new wish goes against something the instructions or a part's description still say, such as a length, a language or "one paragraph", change that as well: its AI follows either.
- Each thing the user wants to see besides is a new part, also when another part has something like it. What they no longer want to see is a part to remove, along with what the instructions say of it. To bring one back, pass its name alone, which gives it back as it was, and put back what you took out of the instructions for it.
- Write for every text it will run on, never about the one it is tried on. Keep it short and plain: what the user asked for, without rules of your own.
- The card shows a part as plain text with its line breaks, not Markdown: no bold or headings, and a list is a line for each item.
- Write in the language the action is in, and a new one in the user's language.
- These stand for what a run fills in: ${TOKENS}.`

const READ_ACTIONS_SCHEMA: ChatToolEntry["inputSchema"] = {
  type: "object",
  properties: {
    action: { type: "string", description: "The action's name, or its id where two share a name." },
  },
  additionalProperties: false,
}

const DRAFT_ACTION_SCHEMA: ChatToolEntry["inputSchema"] = {
  type: "object",
  properties: {
    asked: {
      type: "array",
      items: { type: "string" },
      description:
        "Each thing the user wants the action to do or show, one an item, in a few words of theirs. The answer is checked against these.",
    },
    action: {
      type: "string",
      description: "The action to change: its name, or its id. Leave out for a new action.",
    },
    start_over: {
      type: "boolean",
      description:
        "True to start from the action as the user has it saved, without what this chat changed since.",
    },
    name: {
      type: "string",
      description: "The name of a new action, or to rename one. Short: it is the button's label.",
    },
    icon: { type: "string", enum: [...CURATED_ICON_OPTIONS] },
    edits: {
      type: "array",
      description:
        "Changes to the instructions an action has, each in one place. Not for its parts.",
      items: {
        type: "object",
        properties: {
          find: {
            type: "string",
            description:
              "The text to replace, copied exactly and no longer than it has to be. Empty to add `replace` at the end of the instructions.",
          },
          replace: { type: "string", description: "What goes there. Empty to take the text out." },
        },
        required: ["find", "replace"],
        additionalProperties: false,
      },
    },
    instructions: {
      type: "string",
      description:
        "All of the instructions, for a new action. To change those an action has, use `edits`.",
    },
    parts: {
      type: "array",
      description:
        "The parts of the answer to add, change, remove or bring back, not the ones that stay as they are.",
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "The part's name now, or a new part's name." },
          description: {
            type: "string",
            description:
              "What the action's AI writes in it, how long and in which language. Left out, a part keeps the one it has, or had when it was taken out.",
          },
          new_name: { type: "string", description: "To rename the part." },
          remove: { type: "boolean", description: "Only for a part the user no longer wants." },
          after: {
            type: "string",
            description:
              "The part it goes after, to move it or to put a new one there. Empty to put it first. A new part goes last when left out.",
          },
        },
        required: ["name"],
        additionalProperties: false,
      },
    },
    card: {
      type: "object",
      description:
        "To show the answer on Read Frog's dictionary card, for a word or phrase with its meaning: the name of the part that goes in each place. It needs `heading`, the large line at the top, and `main`. Parts not named here follow under them.",
      properties: Object.fromEntries(
        Object.keys(CARD_PLACES).map((place) => [place, { type: "string" }]),
      ),
      additionalProperties: false,
    },
    list: {
      type: "boolean",
      description: "To show the parts one under the other instead, as a new action does.",
    },
    text: {
      type: "string",
      description:
        "What to try it on, just as the user would select it on a page: a text they gave for it, or, when none is selected in this chat, a short one of your own that suits the action. Left out, the text they last selected.",
    },
  },
  required: ["asked"],
  additionalProperties: false,
}

/**
 * The AI a new action runs on: the one Chat runs on when that is the user's
 * own, who may have no other; else the one the options page starts one on.
 */
function newActionProviderId({ providersConfig, chat }: Config): string {
  const own = resolveProviderRefForCapability("customAction", providersConfig, chat.providerId)
  return own?.kind === "local" && isUsableProviderRef(own)
    ? own.id
    : DEFAULT_BUILT_IN_AI_PROVIDER_ID
}

/** Whether the action's AI is given the page's text. */
function readsPage({ systemPrompt, prompt, outputSchema }: ActionDefinition): boolean {
  const token = getSelectionToolbarCustomActionTokenCellText("webContent")
  return [systemPrompt, prompt, ...outputSchema.map((field) => field.description)].some((text) =>
    text.includes(token),
  )
}

const quoteNames = (fields: readonly { name: string }[]) =>
  fields.map((field) => JSON.stringify(field.name)).join(", ")

/** Whether an answer's part is the list of marks a card draws, or there are none to draw. */
function isAnnotationList(value: unknown): boolean {
  if (typeof value !== "string" || value.trim() === "") return true
  try {
    return Array.isArray(JSON.parse(value))
  } catch {
    return false
  }
}

/** Marks a card would show as they are: it draws no Markdown. */
const MARKDOWN = /\*\*[^*\n]+\*\*|^#{1,6} |^\|.*\|$|```/m

/**
 * Chat's tools for the user's AI actions. Neither saves anything:
 * `draft_action` keeps the version it made with its call, and only the user
 * can save it, from the card the panel shows for it.
 */
export function createActionTools({
  conversation,
  readPageText,
  runAction = runActionInBackground,
}: ActionToolsContext): ChatToolEntry[] {
  const madeInTurn: ChatActionVersion[] = []
  // One at a time: a second version of an action starts from the first.
  let queue: Promise<unknown> = Promise.resolve()

  const readState = async () => {
    const [config, locked] = await Promise.all([
      getLocalConfig(),
      storage.getItem<string[]>(CONFIG_SYNC_LOCKED_ITEM),
    ])
    if (!config) return null
    const inChat = conversation().flatMap(({ parts }) =>
      parts.flatMap((part) => versionIn(part) ?? []),
    )
    const versions = [
      ...inChat,
      ...madeInTurn.filter((made) => !inChat.some((version) => version.id === made.id)),
    ]
    return {
      config,
      locked: new Set(locked ?? []),
      versions,
      actions: actionsInChat(config.selectionToolbar, versions),
    }
  }

  const unknownAction = (named: string, actions: readonly ActionInChat[]) =>
    failed(
      `There is no AI action named ${JSON.stringify(named)}. There are: ${actions.map(({ definition }) => JSON.stringify(definition.name)).join(", ")}.`,
    )

  const draft = async (
    args: Record<string, unknown>,
    abortSignal: AbortSignal | undefined,
  ): Promise<ChatToolOutput> => {
    if (madeInTurn.length >= MAX_VERSIONS_PER_TURN) {
      return failed(
        `This answer has made ${MAX_VERSIONS_PER_TURN} versions, the most one answer makes. Tell the user how the last one stands and what still falls short, and that you can go on if they ask.`,
      )
    }
    const state = await readState()
    if (!state) return failed("Read Frog's settings could not be read. Say so.")
    const { config, locked, versions, actions } = state

    const named = typeof args.action === "string" ? args.action.trim() : ""
    const current = named ? findAction(actions, named, conversation()) : undefined
    if (named && !current) return unknownAction(named, actions)
    const startsOver = current?.saved !== undefined && args.start_over === true
    const definition = startsOver ? toActionDefinition(current.saved!) : current?.definition
    if (current?.saved && isLockedAction(locked, current.saved.id)) {
      return failed(
        `${JSON.stringify(current.saved.name)} was changed by a newer version of Read Frog on another of the user's devices, and cannot be changed here until Read Frog is updated. Say so.`,
      )
    }

    const original = definition && isBuiltInActionId(definition.id) && definition.id
    // The chat's versions of its copy are all of the one, also when this starts from the original again.
    const copy =
      original &&
      versions.findLast(
        ({ replaces, action }) =>
          replaces === original && !findSelectionToolbarAction(config.selectionToolbar, action.id),
      )
    const base: ActionDefinition = definition
      ? original
        ? { ...definition, id: copy ? copy.action.id : getRandomUUID() }
        : definition
      : {
          id: getRandomUUID(),
          name: "",
          icon: "tabler:sparkles",
          systemPrompt: "",
          prompt: i18n.t("options.selectionToolbar.customActions.templates.blank.prompt"),
          outputSchema: [],
        }
    const drafted = applyActionDraft(base, args, historyInChat(base.id, versions))
    if (!drafted.ok) {
      return failed(
        [
          `No version was made:\n${drafted.problems.map((problem) => `- ${problem}`).join("\n")}`,
          ...(current?.leftAside ? [`${LEFT_ASIDE} Read it with ${READ_ACTIONS_TOOL}.`] : []),
          `Correct this and call ${DRAFT_ACTION_TOOL} again.`,
        ].join("\n"),
      )
    }
    // Marks no other look can draw: the model did not take them out, and would put them back.
    const dropped =
      drafted.dropped.length > 0 &&
      `${drafted.dropped.map((name) => JSON.stringify(name)).join(", ")} went along: it is the JSON of marks on a card, which this version does not draw and would show as it is. Leave it out, unless they want those marks back.`
    // As the options page names a new action. Two may share a name, but the user could not tell them
    // apart; a copy may have the name of its original, which it takes the place of.
    const taken = actions
      .filter((other) => other !== current)
      .filter(({ saved }) => !saved || saved.id !== current?.copyOf)
      .map((other) => other.definition.name)
    const action: ActionDefinition = {
      ...drafted.action,
      ...(drafted.action.name !== base.name && {
        name: getUniqueName(drafted.action.name, new Set(taken)),
      }),
    }
    if (isSameDefinition(action, current?.definition)) {
      return failed(
        startsOver
          ? "No version was made: the action is as the user has it saved, with nothing to take back. Say so, or pass what they want to be different."
          : `No version was made: this changes nothing in the action. ${dropped || "`asked` alone does nothing: what is to be different goes in `name`, `icon`, `edits`, `parts`, `card` or `list`."}`,
      )
    }

    const targetCode = config.language.targetCode
    const { selection, paragraph, page } = lastContext(conversation(), base.id)
    const example = definition && previewExample(current?.saved, definition, targetCode)
    const passed = typeof args.text === "string" ? args.text.trim() : ""
    // Asked for an action that rewrites, GPT-6 Luna passed the message that asks for it one time in
    // five. It is known by the words Chat puts before what the user typed.
    const givenText = passed.includes(actionSubjectText({ kind: "new" })) ? "" : passed
    // The conversation may not have a version yet that was made in this very step.
    const madeNow = madeInTurn.findLast((made) => made.action.id === base.id)
    const text = clipSelection(
      givenText || madeNow?.example.selection || selection || example?.selection || "",
    )
    if (!text) {
      return failed(
        "No version was made: nothing is selected in this chat, so there is no text to try it on. Pass `text`: one the user gave, or a short one of your own that suits the action.",
      )
    }

    const providerId = current?.saved?.providerId ?? newActionProviderId(config)
    const provider = resolveProviderRefForCapability(
      "customAction",
      config.providersConfig,
      providerId,
    )
    if (!isUsableProviderRef(provider)) {
      return failed(
        `No version was made: the AI that runs ${JSON.stringify(action.name)} is turned off or gone, so it cannot be tried. Tell the user to pick another one for this action in Read Frog's options, on the AI actions page.`,
      )
    }
    const request = buildCustomActionExecutionRequest({
      analyticsSurface: "side_panel",
      executionContext: {
        action: { ...current?.saved, ...action, providerId, enabled: true },
        provider,
        targetCode,
        promptTokens: {
          selection: text,
          // The model may pass the selected text itself, or a piece of its paragraph.
          paragraphs: truncateContextTextForCustomAction(
            [paragraph, example?.paragraph].find((around) => around?.includes(text)) ?? text,
          ),
          targetLanguage: LANGUAGE_ENGLISH_NAMES[targetCode],
          webTitle: page?.title ?? "",
          webUrl: page?.url ?? "",
          webContent: readsPage(action) ? truncateWebPageContent(await readPageText()) : "",
        },
      },
    })
    // A copy runs at the level picked for its original, which it is saved with.
    const reasoningUse = current?.saved?.id ?? action.id

    let answer: Record<string, unknown> | null
    try {
      const { output } = await runAction(
        {
          ...request.payload,
          ...(provider.kind === "system" && { builtInAiReasoningUse: reasoningUse }),
        },
        abortSignal,
      )
      answer = withSelectionOutputValues(output, request.selectionValues)
    } catch (error) {
      if (abortSignal?.aborted) throw error
      const reason = error instanceof Error ? error.message : String(error)
      return failed(
        `The version could not be tried, so there is none to save: the action's AI failed. ${reason} Say so. Do not try again in this answer.`,
        error instanceof BackgroundStreamError && error.action ? { action: error.action } : {},
      )
    }
    if (!answer) {
      return failed(
        "The version could not be tried, so there is none to save: the action's AI gave no answer in the parts it was asked for.",
      )
    }

    const version: ChatActionVersion = JSON.parse(
      JSON.stringify({
        id: getRandomUUID(),
        action,
        from: current?.saved,
        replaces: current?.copyOf ?? (original || undefined),
        providerId,
        example: { selection: text, targetCode, answer },
      } satisfies ChatActionVersion),
    )
    madeInTurn.push(version)

    const asked = (Array.isArray(args.asked) ? args.asked : []).filter(
      (item) => typeof item === "string" && item.trim(),
    )
    // Taken back in the chat before the user saved any of it. The version is kept all the same: the
    // next one starts from it, and not from the last.
    const isAsBefore = isSameDefinition(action, version.from)
    const hidden = partsNotShown(action)
    const removed = (version.from?.outputSchema ?? []).filter(
      (field) =>
        !drafted.dropped.includes(field.name) &&
        !action.outputSchema.some((candidate) => candidate.id === field.id),
    )
    const unmarked = action.outputSchema.filter(
      (field) => isAnnotationField(field) && !isAnnotationList(answer[field.name]),
    )
    const triesLeft = MAX_VERSIONS_PER_TURN - madeInTurn.length
    const saveLabel = i18n.t("sidePanel.chat.actionVersion.save")
    const notes = [
      current?.leftAside && LEFT_ASIDE,
      version.replaces &&
        !isAsBefore &&
        "This is a copy of Read Frog's own action, which cannot be changed itself. Saved, the copy takes its place.",
      hidden.length > 0 &&
        `The action's card has a design of its own, which has no place for ${hidden.map((name) => JSON.stringify(name)).join(", ")}: the user will not see ${hidden.length === 1 ? "it" : "them"} there. Say so, and offer to show the parts as a list.`,
      removed.length > 0 &&
        `${quoteNames(removed)} ${removed.length === 1 ? "is" : "are"} gone. An instruction that asked for what was there makes its AI write it in another part now: take such lines out with \`edits\`.`,
      dropped,
      unmarked.length > 0 &&
        `${quoteNames(unmarked)} is no longer the JSON the card draws its marks from, so the card shows nothing of it. Take back what you changed of its format.`,
      // An answer that repeats the text has the text's own marks.
      !MARKDOWN.test(text) &&
        MARKDOWN.test(Object.values(answer).join("\n")) &&
        "The answer has Markdown marks, such as ** or #, which the card shows as they are. Change the action so that it writes none.",
    ].filter((note) => typeof note === "string")
    const name = JSON.stringify(action.name)
    return {
      text: [
        isAsBefore
          ? `${name} is as the user's settings have it again, and was tried once more. There is nothing to save: its card has no button.`
          : `A version of ${name} was made and tried. It is not saved: only the user can, with “${saveLabel}” on its card.`,
        ...notes,
        // The model wrote all of a new one.
        ...(version.from && !isAsBefore ? [`What it changes:\n${describeChanges(version)}`] : []),
        `Tried on:\n<text>\n${text}\n</text>`,
        `Its AI answered:\n<answer>\n${cardAnswerText({ answer })}\n</answer>`,
        `The card shows it as ${describeCard(action)}.`,
        `The user asked for:\n${asked.map((item, index) => `${index + 1}. ${item}`).join("\n")}\nLook for each of these in the answer and on the card${current?.leftAside ? ", but for what only the version they passed over had" : ""}. ${
          triesLeft > 0
            ? `If one is missing, or the version changes or removes something they did not ask for, call ${DRAFT_ACTION_TOOL} again before you write to the user (${triesLeft} more in this answer).`
            : "This answer can make no more versions: tell the user of any that is missing."
        } When all are there, ${
          isAsBefore
            ? "say in one sentence that the action is back as it was, with nothing to save."
            : `say in one or two sentences what is different, and that “${saveLabel}” on the card saves it.`
        } Do not repeat the answer: the user sees it.${version.from && !isAsBefore ? " If they then turn this version down, pass `start_over` with the next." : ""}`,
      ].join("\n\n"),
      version,
    }
  }

  return [
    {
      name: READ_ACTIONS_TOOL,
      effect: "read",
      description: READ_ACTIONS_DESCRIPTION,
      inputSchema: READ_ACTIONS_SCHEMA,
      run: async (args) => {
        const state = await readState()
        if (!state) return failed("Read Frog's settings could not be read. Say so.")
        const named = typeof args.action === "string" ? args.action.trim() : ""
        if (!named) return { text: listActions(state.actions, state.locked) }
        const action = findAction(state.actions, named, conversation())
        if (!action) return unknownAction(named, state.actions)
        const notes = [
          action.version &&
            `As its last version in this chat has it, which is not saved.${action.saved ? " If the user turned that one down, pass `start_over` when you change the action." : ""}`,
          action.leftAside && LEFT_ASIDE,
          action.saved &&
            isBuiltInActionId(action.saved.id) &&
            `Read Frog's own action. It cannot be changed itself: ${DRAFT_ACTION_TOOL} changes a copy, which takes its place once saved.`,
        ].filter((note) => typeof note === "string")
        return { text: [...notes, describeAction(action.definition)].join("\n\n") }
      },
    },
    {
      name: DRAFT_ACTION_TOOL,
      effect: "create",
      description: DRAFT_ACTION_DESCRIPTION,
      inputSchema: DRAFT_ACTION_SCHEMA,
      run: async (args, { abortSignal }) => {
        const result = queue.then(async () => await draft(args, abortSignal))
        queue = result.catch(() => {})
        return await result
      },
    },
  ]
}
