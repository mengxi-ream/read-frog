import type { NoteOriginInput } from "@read-frog/definitions"
import type { SaveToNotebaseOutcome } from "./use-save-to-notebase"
import type { SurfaceByFeature } from "@/types/analytics"
import type { ConnectedAppId, SaveDestination } from "@/types/config/connected-apps"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { IconChevronDown, IconExternalLink, IconSettings } from "@tabler/icons-react"
import { useEffect, useState } from "react"
import { SaveDestinationIcon } from "@/components/connected-app-icon"
import { Button } from "@/components/ui/base-ui/button"
import { ButtonGroup } from "@/components/ui/base-ui/button-group"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/base-ui/dropdown-menu"
import { useSelectionPopoverOverlayProps } from "@/components/ui/selection-popover"
import { SELECTION_TOOLBAR_FOOTER_COMPACT_CLASSES } from "@/components/ui/selection-popover/selection-toolbar-footer-compact"
import { useConnectedAppStates } from "@/hooks/use-maimemo-connected"
import { CONNECTED_APP_IDS } from "@/types/config/connected-apps"
import { authClient } from "@/utils/auth/auth-client"
import {
  canSaveToConnectedApp,
  getEffectiveSaveDestination,
} from "@/utils/connected-apps/action-settings"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { buildConnectedAppRoute, buildCustomActionOptionsRoute } from "@/utils/navigation"
import { sanitizeCustomActionNotebaseConnection } from "@/utils/notebase/connection"
import { cn } from "@/utils/styles/utils"
import { getConnectedAppName } from "./connected-app-toasts"
import { useSaveNote } from "./use-save-note"

function saveLabel(destination: SaveDestination): string {
  if (destination === "notebase") return i18n.t("action.saveToNotebase")
  return i18n.t(`connectedApps.saveTo.${destination}`)
}

function destinationName(destination: SaveDestination): string {
  return destination === "notebase"
    ? i18n.t("connectedApps.names.notebase")
    : getConnectedAppName(destination)
}

/**
 * The popover's save button, split: the main part saves to the action's
 * default destination; the menu saves this one result somewhere else, or
 * sends the reader to connect an app or turn it on for the action. Nothing in
 * it changes the default.
 */
export function SaveNoteButton({
  action,
  failed,
  isRunning,
  result,
  edited = false,
  invalid = false,
  onSavingChange,
  surface,
  getNoteOrigin,
  onSave,
}: {
  action: SelectionToolbarCustomAction
  /** The run ended in an error: `result` is only what streamed before it, so it is not saved. */
  failed: boolean
  isRunning: boolean
  /** The note to save, with any edits the reader made. */
  result: Record<string, unknown> | null
  /** Whether the reader changed `result` from the answer. */
  edited?: boolean
  /** An edit left a value the note cannot be saved with. */
  invalid?: boolean
  /** Told when a save starts and ends, for what must wait for it. */
  onSavingChange?: (saving: boolean) => void
  surface: SurfaceByFeature["note_save"]
  /** Where the note came from, read when the save starts. */
  getNoteOrigin?: () => NoteOriginInput | null
  /** After a press, with what became of it. */
  onSave?: (outcome: SaveToNotebaseOutcome) => void
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  // Maimemo's connection is the account's: asked when this action uses it, or
  // when the menu shows it. Until the answer, an action set up for Maimemo is
  // taken at its word, and a save finds out.
  const usesMaimemo = action.maimemo?.enabled === true || action.saveDestination === "maimemo"
  const connected = useConnectedAppStates({
    enabled: usesMaimemo || menuOpen,
    maimemoWhileUnknown: usesMaimemo,
  })
  const overlay = useSelectionPopoverOverlayProps()
  const connection = sanitizeCustomActionNotebaseConnection(
    action.notebaseConnection,
    action.outputSchema,
  )
  const { isPending: isSessionPending } = authClient.useSession()
  const { save, isSaving, savingApp, isAuthenticated, hasCurrentAccount } = useSaveNote()
  const defaultDestination = getEffectiveSaveDestination(connected, action)

  useEffect(() => {
    onSavingChange?.(isSaving)
  }, [isSaving, onSavingChange])

  const noResult = isRunning || failed || !result || invalid
  const cannotSaveTo = (destination: SaveDestination) => {
    if (destination !== "notebase") return noResult || isSaving
    return connection
      ? isSessionPending || noResult || (isAuthenticated && !hasCurrentAccount) || isSaving
      : isSessionPending || noResult
  }

  const saveTo = (destination: SaveDestination) => {
    if (!result) return
    void save({
      action,
      results: [result],
      editedNoteCount: edited ? 1 : 0,
      surface,
      origin: getNoteOrigin?.() ?? null,
      destination,
      // A save that failed and was tried again from its toast ends here too.
      onRetried: (outcome) => onSave?.(outcome),
    }).then((outcome) => onSave?.(outcome))
  }

  const openOptions = (route: `/${string}`) => {
    void sendMessage("openOptionsPage", { route })
  }

  const isSavingDefault =
    defaultDestination === "notebase" ? !!connection && isSaving && !savingApp : savingApp !== null
  const label = isSavingDefault
    ? i18n.t("action.saveToNotebaseSaving")
    : saveLabel(defaultDestination)
  const others = (["notebase", ...CONNECTED_APP_IDS] as const).filter(
    (destination) => destination !== defaultDestination,
  )

  const appRow = (app: ConnectedAppId) => {
    if (canSaveToConnectedApp(connected, action, app)) {
      const detail = app === "anki" ? action.anki?.deckName : action.maimemo?.notepadTitle
      return (
        <DropdownMenuItem key={app} disabled={cannotSaveTo(app)} onClick={() => saveTo(app)}>
          <SaveDestinationIcon destination={app} />
          <span className="truncate">{destinationName(app)}</span>
          <span className="ml-auto max-w-32 truncate pl-3 text-xs text-muted-foreground">
            {detail}
          </span>
        </DropdownMenuItem>
      )
    }
    return (
      <DropdownMenuItem
        key={app}
        onClick={() =>
          openOptions(
            buildConnectedAppRoute(app, {
              intent: connected[app] ? "enable" : "connect",
              actionId: action.id,
            }),
          )
        }
      >
        <SaveDestinationIcon destination={app} className="opacity-60" />
        <span className="truncate text-muted-foreground">{destinationName(app)}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1 pl-3 text-xs text-muted-foreground">
          {i18n.t(connected[app] ? "connectedApps.menu.goEnable" : "connectedApps.menu.goConnect")}
          <IconExternalLink className="size-3!" />
        </span>
      </DropdownMenuItem>
    )
  }

  // Shrinks with the footer: the label truncates, then gives way to the icon.
  return (
    <ButtonGroup data-slot="save-note-button" className="min-w-0 shrink">
      <Button
        type="button"
        variant="brand"
        size="sm"
        className={cn("min-w-0 shrink", SELECTION_TOOLBAR_FOOTER_COMPACT_CLASSES.button)}
        title={label}
        disabled={cannotSaveTo(defaultDestination)}
        onClick={() => saveTo(defaultDestination)}
      >
        <SaveDestinationIcon destination={defaultDestination} className="size-3.5" />
        <span className={cn("truncate", SELECTION_TOOLBAR_FOOTER_COMPACT_CLASSES.label)}>
          {label}
        </span>
      </Button>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="brand"
              size="sm"
              className="w-6 shrink-0 border-l border-l-black/10 px-0"
              aria-label={i18n.t("connectedApps.menu.label")}
              title={i18n.t("connectedApps.menu.label")}
              disabled={noResult || isSaving}
            />
          }
        >
          <IconChevronDown />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          container={overlay.container}
          positionerClassName={overlay.positionerClassName}
          align="end"
          side="bottom"
          className="w-auto max-w-80 min-w-56"
        >
          <DropdownMenuGroup>
            <DropdownMenuLabel>{i18n.t("connectedApps.menu.label")}</DropdownMenuLabel>
            {others.map((destination) =>
              destination === "notebase" ? (
                <DropdownMenuItem
                  key={destination}
                  disabled={cannotSaveTo("notebase")}
                  onClick={() => saveTo("notebase")}
                >
                  <SaveDestinationIcon destination="notebase" />
                  <span className="truncate">{destinationName("notebase")}</span>
                  {connection && (
                    <span className="ml-auto max-w-32 truncate pl-3 text-xs text-muted-foreground">
                      {connection.notebaseNameSnapshot}
                    </span>
                  )}
                </DropdownMenuItem>
              ) : (
                appRow(destination)
              ),
            )}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => openOptions(buildCustomActionOptionsRoute(action.id, { tab: "save" }))}
          >
            <IconSettings className="text-muted-foreground" />
            <span className="truncate">{i18n.t("connectedApps.menu.changeDefault")}</span>
            <IconExternalLink className="ml-auto size-3! text-muted-foreground" />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  )
}
