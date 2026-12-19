import type {
  ActionAnkiSettings,
  ActionMaimemoSettings,
  ConnectedAppId,
  SaveDestination,
} from "@/types/config/connected-apps"
import { IconChevronDown, IconExternalLink } from "@tabler/icons-react"
import { useAtom, useSetAtom } from "jotai"
import { useState } from "react"
import { SaveDestinationIcon } from "@/components/connected-app-icon"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/base-ui/collapsible"
import { Switch } from "@/components/ui/base-ui/switch"
import { useConnectedAppStates } from "@/hooks/use-maimemo-connected"
import { SAVE_DESTINATIONS } from "@/types/config/connected-apps"
import {
  canSaveToConnectedApp,
  getEffectiveSaveDestination,
  withConnectedAppTurnedOff,
} from "@/utils/connected-apps/action-settings"
import { buildConnectedAppRoute, getSaveToCardId } from "@/utils/navigation"
import { sanitizeCustomActionNotebaseConnection } from "@/utils/notebase/connection"
import { cn } from "@/utils/styles/utils"
import { saveToCardsOpenAtom } from "../atoms"
import { showTurnOnFailedToast, useTurnedOnSettings } from "../connected-apps/use-connected-apps"
import { useActionEditor } from "./action-editor"
import { AnkiDestinationSettings } from "./anki-destination-settings"
import { MaimemoDestinationSettings } from "./maimemo-destination-settings"
import { destinationName, t, useSaveSettings } from "./save-to-settings"

/**
 * Which apps are connected, read again when the page comes back into view:
 * the reader connects Maimemo on the website. Until the account answers, the
 * action's own Maimemo switch stands in.
 */
function useConnectedForTab() {
  const { values } = useSaveSettings()
  return useConnectedAppStates({
    refetchOnReturn: true,
    maimemoWhileUnknown: values.maimemo?.enabled === true,
  })
}

function DefaultDestinationChoice() {
  const connected = useConnectedForTab()
  const { values, update } = useSaveSettings()
  const current = getEffectiveSaveDestination(connected, values)
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="text-sm font-medium">{t("defaultLabel")}</span>
      <div
        role="radiogroup"
        aria-label={t("defaultLabel")}
        className="flex gap-0.5 rounded-lg bg-muted p-0.5"
      >
        {SAVE_DESTINATIONS.map((destination) => {
          const usable =
            destination === "notebase" || canSaveToConnectedApp(connected, values, destination)
          const checked = current === destination
          return (
            <button
              key={destination}
              type="button"
              role="radio"
              aria-checked={checked}
              disabled={!usable}
              onClick={() => update({ saveDestination: destination })}
              className={cn(
                "flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                checked && "bg-background text-foreground shadow-xs",
              )}
            >
              <SaveDestinationIcon destination={destination} className="size-3.5" />
              {destinationName(destination)}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function DestinationCard({
  destination,
  summary,
  control,
  children,
}: {
  destination: SaveDestination
  summary: React.ReactNode
  /** Beside the title, outside the part that opens the card. */
  control?: React.ReactNode
  children: React.ReactNode
}) {
  const connected = useConnectedForTab()
  const { values } = useSaveSettings()
  const [openCards, setOpenCards] = useAtom(saveToCardsOpenAtom)
  const open =
    openCards[destination] ?? getEffectiveSaveDestination(connected, values) === destination
  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => setOpenCards((cards) => ({ ...cards, [destination]: next }))}
      id={getSaveToCardId(destination)}
      data-destination={destination}
      // Clears the narrow-width sticky top bar when a link scrolls to the card.
      className="scroll-mt-14 rounded-xl border md:scroll-mt-4"
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <SaveDestinationIcon destination={destination} className="size-4.5" />
          <span className="shrink-0 text-sm font-medium">{destinationName(destination)}</span>
          <span className="min-w-0 truncate text-xs text-muted-foreground">{summary}</span>
          <IconChevronDown
            className={cn(
              "ml-auto size-4 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-180",
            )}
          />
        </CollapsibleTrigger>
        {control}
      </div>
      <CollapsibleContent className="border-t px-4 py-4">{children}</CollapsibleContent>
    </Collapsible>
  )
}

function NotebaseSummary() {
  const { values } = useSaveSettings()
  const connection = sanitizeCustomActionNotebaseConnection(
    values.notebaseConnection,
    values.outputSchema,
  )
  if (!connection) return <>{t("notebaseNotConnected")}</>
  return (
    <>
      {t("notebaseSummary", [
        connection.notebaseNameSnapshot,
        String(connection.mappings.length),
        String(connection.skippedFieldIds?.length ?? 0),
      ])}
    </>
  )
}

function ConnectedAppCard({ app }: { app: ConnectedAppId }) {
  const connectedApps = useConnectedForTab()
  const { action } = useActionEditor().state
  const { values, update } = useSaveSettings()
  const setOpenCards = useSetAtom(saveToCardsOpenAtom)
  const turnedOnSettings = useTurnedOnSettings()
  // Maimemo on an action with no word field: shown on, and on once a field is picked.
  const [waitingForWordField, setWaitingForWordField] = useState(false)
  const connected = connectedApps[app]
  const settings = app === "anki" ? values.anki : values.maimemo
  const enabled = settings?.enabled === true

  const connectLink = (
    <a
      href={`#${buildConnectedAppRoute(app, { intent: "connect", actionId: action.id })}`}
      className="flex shrink-0 items-center gap-1 text-xs text-foreground hover:underline"
    >
      {t("goConnect")}
      <IconExternalLink className="size-3" />
    </a>
  )

  const setEnabled = async (checked: boolean) => {
    setWaitingForWordField(false)
    if (!checked) {
      const off = withConnectedAppTurnedOff(values, app)
      update({ [app]: off[app], saveDestination: off.saveDestination })
      return
    }
    setOpenCards((cards) => ({ ...cards, [app]: true }))
    const on = await turnedOnWithToast(app)
    if (on) update(on)
    else if (on === null) setWaitingForWordField(true)
  }

  const turnOnWithWordField = async (wordFieldId: string) => {
    const on = await turnedOnWithToast("maimemo", wordFieldId)
    if (!on) return
    setWaitingForWordField(false)
    update(on)
  }

  /** The settings to turn on with; null to wait for a word field, false when Maimemo failed (said in a toast). */
  const turnedOnWithToast = async (on: ConnectedAppId, wordFieldId?: string) => {
    try {
      return await turnedOnSettings({ ...action, ...values }, on, wordFieldId)
    } catch (error) {
      showTurnOnFailedToast(error)
      return false
    }
  }

  const summary = !connected
    ? t("notConnected")
    : !enabled
      ? t("notEnabled")
      : app === "anki"
        ? values.anki?.deckName
        : values.maimemo?.notepadId
          ? values.maimemo.notepadTitle
          : t("maimemo.noNotepadSummary")

  return (
    <DestinationCard
      destination={app}
      summary={summary}
      control={
        connected ? (
          <Switch
            checked={enabled || waitingForWordField}
            onCheckedChange={(checked) => void setEnabled(checked)}
            aria-label={destinationName(app)}
          />
        ) : (
          connectLink
        )
      }
    >
      {!connected ? (
        <p className="text-xs text-muted-foreground">{t(`${app}.connectFirst`)}</p>
      ) : app === "anki" ? (
        <AnkiDestinationSettings
          enabled={enabled}
          onChange={(anki: ActionAnkiSettings) => update({ anki })}
        />
      ) : (
        <MaimemoDestinationSettings
          enabled={enabled}
          waitingForWordField={waitingForWordField}
          onChange={(maimemo: ActionMaimemoSettings) => update({ maimemo })}
          onPickWordFieldToTurnOn={(wordFieldId) => void turnOnWithWordField(wordFieldId)}
        />
      )}
    </DestinationCard>
  )
}

/**
 * Where the action's results are saved: one default for its save button, and
 * a card for each destination's settings.
 */
export function SaveToTab({ notebase }: { notebase: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-4">
      <DefaultDestinationChoice />
      <DestinationCard destination="notebase" summary={<NotebaseSummary />}>
        {notebase}
      </DestinationCard>
      <ConnectedAppCard app="anki" />
      <ConnectedAppCard app="maimemo" />
    </div>
  )
}
