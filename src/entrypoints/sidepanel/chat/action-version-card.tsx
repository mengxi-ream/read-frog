import type { ReactNode } from "react"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type {
  ActionDefinition,
  ActionVersionChange,
  ChatActionVersion,
} from "@/utils/chat/action-version"
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronDown,
  IconDotsVertical,
  IconInfoCircle,
} from "@tabler/icons-react"
import { useAtomValue, useSetAtom } from "jotai"
import { use, useMemo, useState } from "react"
import { Icon } from "@/components/icon"
import { CustomActionLayoutView } from "@/components/layout-host/custom-action-layout-view"
import { ThemeContext } from "@/components/providers/theme-provider"
import { Button } from "@/components/ui/base-ui/button"
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/base-ui/card"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/base-ui/collapsible"
import { toastManager } from "@/components/ui/base-ui/toast"
import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
} from "@/components/ui/base-ui/trace"
import { configAtom, writeConfigAtom } from "@/utils/atoms/config"
import { controlVisibilityAtoms } from "@/utils/atoms/control-visibility"
import { partsNotShown } from "@/utils/chat/action-look"
import {
  actionVersionBase,
  actionVersionChanges,
  actionVersionState,
} from "@/utils/chat/action-version"
import { withVersionSaved, withVersionUndone } from "@/utils/chat/action-version-save"
import { configSyncLockedAtom, isLockedAction } from "@/utils/config-sync/locked"
import { resolveMaimemoWordField } from "@/utils/connected-apps/action-settings"
import { i18n } from "@/utils/i18n"
import { resolveActionLayout } from "@/utils/layout-host/resolve"
import { createLogger } from "@/utils/logging/logger"
import { getSelectionToolbarItems } from "@/utils/selection-toolbar-items"

const log = createLogger("sidepanel/chat/action-version")

const CHANGE_KINDS = ["added", "changed", "removed"] as const

function changeName(change: ActionVersionChange): string {
  return change.what === "part"
    ? (change.part ?? "")
    : i18n.t(`sidePanel.chat.actionVersion.what.${change.what}`)
}

/**
 * What saving would add, change and remove, by name; opened, the exact words
 * before and after. A new action (`isNew`) has only its words: every part of
 * it is on the card above.
 */
function VersionChanges({
  changes,
  isNew,
}: {
  changes: readonly ActionVersionChange[]
  isNew: boolean
}) {
  const worded = changes.filter((change) => change.before || change.after)
  return (
    <div className="flex flex-col gap-1.5">
      {!isNew && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          {CHANGE_KINDS.map((kind) => {
            const names = changes.filter((change) => change.kind === kind).map(changeName)
            return names.length > 0 ? (
              <div key={kind} className="contents">
                <dt className="text-muted-foreground">
                  {i18n.t(`sidePanel.chat.actionVersion.kind.${kind}`)}
                </dt>
                <dd className="break-words">{names.join(", ")}</dd>
              </div>
            ) : null
          })}
        </dl>
      )}
      {worded.length > 0 && (
        <TraceCollapsible>
          <TraceCollapsibleTrigger className="-my-[3px] py-[3px]">
            {i18n.t("sidePanel.chat.actionVersion.exactWords")}
          </TraceCollapsibleTrigger>
          <TraceCollapsibleContent className="mt-1.5 mb-0.5 flex max-h-60 flex-col gap-2 overflow-y-auto leading-normal">
            {worded.map((change) => (
              <div
                key={`${change.kind}-${change.what}-${change.part}`}
                className="flex flex-col items-start gap-0.5"
              >
                <span className="font-medium text-foreground">{changeName(change)}</span>
                {change.before && (
                  <span
                    dir="auto"
                    className="max-w-full break-words whitespace-pre-wrap line-through decoration-muted-foreground/60"
                  >
                    {change.before}
                  </span>
                )}
                {change.after && (
                  <span
                    dir="auto"
                    className="max-w-full break-words whitespace-pre-wrap text-foreground"
                  >
                    {change.after}
                  </span>
                )}
              </div>
            ))}
          </TraceCollapsibleContent>
        </TraceCollapsible>
      )}
    </div>
  )
}

/** The parts of `base` that notes are saved with and the version doesn't have, by name. */
function unlinkedParts(
  base: SelectionToolbarCustomAction | undefined,
  { outputSchema }: ActionDefinition,
): string[] {
  if (!base) return []
  const { notebaseConnection, anki, maimemo } = base
  const linked = new Set([
    ...(notebaseConnection?.mappings ?? []).map((mapping) => mapping.localFieldId),
    ...(anki?.enabled ? anki.mappings : []).map((mapping) => mapping.fieldId),
    ...(maimemo?.enabled ? [resolveMaimemoWordField(base, maimemo)?.id] : []),
  ])
  return base.outputSchema
    .filter(({ id }) => linked.has(id) && !outputSchema.some((field) => field.id === id))
    .map((field) => field.name)
}

function Note({ warning = false, children }: { warning?: boolean; children: ReactNode }) {
  return (
    <p
      className={
        warning ? "flex items-start gap-2" : "flex items-start gap-2 text-muted-foreground"
      }
    >
      {warning ? (
        <IconAlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
      ) : (
        <IconInfoCircle className="mt-0.5 size-3.5 shrink-0" />
      )}
      <span className="min-w-0 break-words">{children}</span>
    </p>
  )
}

// Stand in the localized text for the icons drawn in their place.
const MENU_MARK = "\uE000"
const ACTION_MARK = "\uE001"

/**
 * How to use an action that was just saved: its button, as it is on the
 * toolbar, or in the toolbar's menu for one that is not pinned.
 */
function UseHint({ action, pinned }: { action: ActionDefinition; pinned: boolean }) {
  const iconClassName = "inline size-3.5 align-[-0.15em] text-foreground"
  const text = pinned
    ? i18n.t("sidePanel.chat.actionVersion.use", [ACTION_MARK])
    : i18n.t("sidePanel.chat.actionVersion.useFromMenu", [MENU_MARK, ACTION_MARK])
  return (
    <span className="min-w-0 flex-1 basis-40 text-muted-foreground">
      {text.split(/([\uE000\uE001])/).map((piece) => {
        if (piece === MENU_MARK) {
          return (
            <IconDotsVertical
              key={piece}
              role="img"
              aria-label={i18n.t("action.moreActions")}
              className={`${iconClassName} -mx-1`}
            />
          )
        }
        if (piece === ACTION_MARK) {
          return (
            <Icon
              key={piece}
              icon={action.icon}
              aria-hidden={false}
              aria-label={action.name}
              className={iconClassName}
            />
          )
        }
        return piece
      })}
    </span>
  )
}

/** Which kind of version it is, while it can be saved. `isNew`: as an action the user hasn't got. */
function versionLabel({ replaces }: ChatActionVersion, isNew: boolean): string {
  if (replaces) return i18n.t("sidePanel.chat.actionVersion.label.copy")
  return i18n.t(
    isNew
      ? "sidePanel.chat.actionVersion.label.newAction"
      : "sidePanel.chat.actionVersion.label.new",
  )
}

/**
 * A version of an AI action, drawn as its card on a page would be: the
 * action's icon and name, the text it was tried on, and what it answered, in
 * its own layout. Under it, what saving would change, and the one button that
 * saves it. Nothing else can: Chat's model has no tool for it.
 *
 * Only an action's last version in the chat is open. The ones before it fold
 * into their header, so the user has one card to decide about.
 */
export function ActionVersionCard({
  version: given,
  versionsInChat,
  onTryAgain,
}: {
  version: ChatActionVersion
  /** Every version the conversation has, in order. */
  versionsInChat: readonly ChatActionVersion[]
  /** Asks the last question again: the answer's `onRegenerate`, and missing with it. */
  onTryAgain?: () => void
}) {
  // A version never changes, but is another object once the conversation is read
  // back at the end of a turn, which would draw the card anew.
  const [version] = useState(given)
  const config = useAtomValue(configAtom)
  const writeConfig = useSetAtom(writeConfigAtom)
  const lockedRecords = useAtomValue(configSyncLockedAtom)
  const theme = use(ThemeContext)?.theme ?? "light"
  const { selectionToolbar } = config
  const isToolbarVisible = useAtomValue(controlVisibilityAtoms.selectionToolbar).visible
  const { action, example, replaces } = version
  const latest =
    versionsInChat.findLast((other) => other.action.id === action.id)?.id === version.id
  const state = actionVersionState(selectionToolbar, version, versionsInChat)
  const base = useMemo(
    () => actionVersionBase(selectionToolbar, version, state),
    [selectionToolbar, version, state],
  )
  const changes = useMemo(() => actionVersionChanges(action, base), [action, base])
  const hidden = useMemo(() => partsNotShown(action), [action])
  const unlinked = unlinkedParts(base, action)
  const toolbarItem = getSelectionToolbarItems(config).find((item) => item.id === action.id)
  // A copy that is saved changes without its original, but gives it its place back when undone.
  const locked = [action.id, base?.id].some((id) => id && isLockedAction(lockedRecords, id))

  const write = (update: Parameters<typeof writeConfig>[0]) => (event: React.MouseEvent) => {
    // The second click of a double click: Undo is where Save was a moment ago.
    if (event.detail > 1) return
    writeConfig(update).catch((error: unknown) => {
      log.error("Could not write a version of an AI action", { error })
      toastManager.add({ type: "error", title: i18n.t("sidePanel.chat.actionVersion.failed") })
    })
  }

  const label = {
    saved: i18n.t("sidePanel.chat.actionVersion.label.saved"),
    unchanged: i18n.t("sidePanel.chat.actionVersion.label.unchanged"),
    outdated: i18n.t("sidePanel.chat.actionVersion.label.outdated"),
    open: latest
      ? versionLabel(version, !base)
      : i18n.t("sidePanel.chat.actionVersion.label.earlier"),
  }[state]

  const header = (
    <CardHeader className="flex items-center gap-2 py-2">
      <Icon icon={action.icon} className="size-4 shrink-0 text-muted-foreground" />
      <CardTitle className="min-w-0 truncate text-base leading-normal font-semibold group-data-[size=sm]/card:text-base">
        {action.name}
      </CardTitle>
      <span className="ml-auto flex shrink-0 items-center gap-1 text-muted-foreground">
        {state === "saved" && <IconCheck className="size-3.5 text-success" />}
        {label}
        {!latest && (
          <IconChevronDown className="size-3.5 transition-transform group-data-panel-open/version:rotate-180" />
        )}
      </span>
    </CardHeader>
  )

  const decision = {
    saved: (
      <>
        <Button
          size="sm"
          variant="outline"
          onClick={write((current) => withVersionUndone(current, version))}
        >
          {i18n.t("sidePanel.chat.actionVersion.undo")}
        </Button>
        {isToolbarVisible && toolbarItem?.shown && (
          <UseHint action={action} pinned={toolbarItem.pinned} />
        )}
      </>
    ),
    unchanged: null,
    open: (
      <>
        <Button
          size="sm"
          variant={latest ? "default" : "outline"}
          onClick={write((current) => withVersionSaved(current, version, versionsInChat))}
        >
          {i18n.t("sidePanel.chat.actionVersion.save")}
        </Button>
        {latest && (
          <span className="min-w-0 text-muted-foreground">
            {i18n.t("sidePanel.chat.actionVersion.orSay")}
          </span>
        )}
      </>
    ),
    outdated: onTryAgain && (
      <Button size="sm" variant="outline" onClick={onTryAgain}>
        {i18n.t("sidePanel.chat.retry")}
      </Button>
    ),
  }[state]

  const body = (
    <>
      <CardContent className="flex flex-col gap-3 border-t py-3">
        <p className="line-clamp-3 break-words text-muted-foreground">
          {i18n.t("sidePanel.chat.actionVersion.triedOn", [example.selection])}
        </p>
        <CustomActionLayoutView
          source={resolveActionLayout(action)}
          outputSchema={action.outputSchema}
          value={example.answer}
          selection={example.selection}
          targetCode={example.targetCode}
          status="done"
          theme={theme}
          speakSurface="side_panel"
        />
      </CardContent>
      {state !== "unchanged" && (
        <CardFooter className="flex-col items-stretch gap-3 rounded-b-lg bg-transparent leading-normal">
          <VersionChanges changes={changes} isNew={!base} />
          {hidden.length > 0 && (
            <Note>{i18n.t("sidePanel.chat.actionVersion.notShown", [hidden.join(", ")])}</Note>
          )}
          {unlinked.length > 0 && (
            <Note>{i18n.t("sidePanel.chat.actionVersion.unlinked", [unlinked.join(", ")])}</Note>
          )}
          {replaces && base?.id === replaces && (
            <Note>{i18n.t("sidePanel.chat.actionVersion.copyNote", [base.name])}</Note>
          )}
          {state === "saved" && !version.from && (
            <Note>{i18n.t("sidePanel.chat.actionVersion.undoRemoves")}</Note>
          )}
          {state === "outdated" && (
            <Note warning>
              {i18n.t("sidePanel.chat.actionVersion.outdatedNote", [action.name])}
            </Note>
          )}
          {locked ? (
            <Note>{i18n.t("configSync.lockedDescription")}</Note>
          ) : (
            decision && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{decision}</div>
            )
          )}
        </CardFooter>
      )}
    </>
  )

  return (
    <Card size="sm" className="gap-0 rounded-lg border py-0 ring-0">
      {latest ? (
        <>
          {header}
          {body}
        </>
      ) : (
        <Collapsible>
          <CollapsibleTrigger className="group/version w-full cursor-pointer rounded-lg text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            {header}
          </CollapsibleTrigger>
          <CollapsibleContent>{body}</CollapsibleContent>
        </Collapsible>
      )}
    </Card>
  )
}
