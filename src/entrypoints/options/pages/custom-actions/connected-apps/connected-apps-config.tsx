import type { ConnectedAppId } from "@/types/config/connected-apps"
import type { ConnectedAppError } from "@/utils/connected-apps/types"
import { IconDots, IconSettings, IconUnlink } from "@tabler/icons-react"
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai"
import { useEffect, useId, useRef, useState } from "react"
import { SaveDestinationIcon } from "@/components/connected-app-icon"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/base-ui/alert-dialog"
import { Button } from "@/components/ui/base-ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/base-ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/base-ui/dropdown-menu"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/base-ui/field"
import { Input } from "@/components/ui/base-ui/input"
import { Skeleton } from "@/components/ui/base-ui/skeleton"
import { useMaimemoConnected } from "@/hooks/use-maimemo-connected"
import { DEFAULT_ANKI_CONNECT_URL } from "@/types/config/connected-apps"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { authClient } from "@/utils/auth/auth-client"
import { getMaimemoConnectUrl } from "@/utils/connected-apps/maimemo/connection"
import { findSelectionToolbarAction, getSelectionToolbarActions } from "@/utils/custom-actions"
import { formatUiList, i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { CONNECTED_APPS_SECTION_ID, getConnectedAppCardId, openInNewTab } from "@/utils/navigation"
import { cn } from "@/utils/styles/utils"
import { ConfigItem } from "../../../components/config-item"
import { connectedAppLinkAtom, justEnabledAppAtom } from "../atoms"
import { ConnectedAppActionRows } from "./action-rows"
import { StatusDot } from "./status-dot"
import { useConnectedAppChanges } from "./use-connected-apps"

function t(key: string, substitutions?: string[]) {
  const translate = i18n.t as (key: string, substitutions?: string[]) => string
  return translate(`connectedApps.settings.${key}`, substitutions)
}

const appName = (app: ConnectedAppId) => i18n.t(`connectedApps.names.${app}`)

const ANKI_CONNECT_ADDON_CODE = "2055492159"

/** The link this card was opened by, if it was: read, and turned on for the action once connected. */
function useCardLink(app: ConnectedAppId) {
  const store = useStore()
  const link = useAtomValue(connectedAppLinkAtom)
  const setJustEnabled = useSetAtom(justEnabledAppAtom)
  const changes = useConnectedAppChanges()
  const ownLink = link?.app === app ? link : null
  const sourceAction = ownLink?.actionId
    ? findSelectionToolbarAction(store.get(configFieldsAtomMap.selectionToolbar), ownLink.actionId)
    : undefined

  /** Turns the app on for the action the link came from, and marks its row so it stands out. */
  const turnOnForSource = async () => {
    if (!sourceAction) return
    const settings = app === "anki" ? sourceAction.anki : sourceAction.maimemo
    store.set(connectedAppLinkAtom, null)
    if (settings?.enabled) return
    await changes.turnOn(sourceAction.id, app)
    // Marked even when Maimemo is still waiting for a word field: its row asks for one.
    setJustEnabled({ app, actionId: sourceAction.id })
  }

  return {
    targeted: ownLink !== null,
    intent: ownLink?.intent ?? null,
    sourceAction,
    turnOnForSource,
  }
}

function AppCard({
  app,
  targeted,
  children,
}: {
  app: ConnectedAppId
  targeted: boolean
  children: React.ReactNode
}) {
  return (
    <div
      id={getConnectedAppCardId(app)}
      className={cn(
        "flex scroll-mt-8 flex-col gap-4 rounded-xl border bg-card p-4 transition-shadow",
        targeted && "ring-2 ring-accent/40",
      )}
    >
      {children}
    </div>
  )
}

/**
 * One app's connection: its logo, name and status, and one control on the
 * right: Connect (filled when a popover's link asked for it), Try again after
 * a failed try, or a menu once connected. What connecting needs from the
 * reader, when it needs something, sits underneath.
 */
function ConnectionRow({
  app,
  status,
  control,
  linkNote,
  detail,
}: {
  app: ConnectedAppId
  status: React.ReactNode
  control: React.ReactNode
  /** What connecting does for the action a popover's link came from. */
  linkNote?: string
  detail?: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <SaveDestinationIcon destination={app} className="size-8 rounded-lg" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm leading-5 font-medium">{appName(app)}</span>
          {linkNote && <span className="text-[13px] leading-[18px]">{linkNote}</span>}
          <div className="text-[13px] leading-[18px] text-muted-foreground">{status}</div>
        </div>
        <div className="flex h-8 shrink-0 items-center">{control}</div>
      </div>
      {detail && <div className="pl-11">{detail}</div>}
    </div>
  )
}

function ConnectedStatus() {
  return (
    <span className="flex items-center gap-1.5">
      <StatusDot tone="success" />
      {t("connected")}
    </span>
  )
}

function ProblemStatus({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1.5 text-foreground">
      <StatusDot tone="warning" />
      {children}
    </span>
  )
}

/** The confirmation before forgetting a connection, saying what happens to the actions. */
function DisconnectDialog({
  app,
  open,
  onOpenChange,
}: {
  app: ConnectedAppId
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const changes = useConnectedAppChanges()
  const selectionToolbar = useAtomValue(configFieldsAtomMap.selectionToolbar)
  const defaults = getSelectionToolbarActions(selectionToolbar).filter(
    (action) => action.saveDestination === app,
  )
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("disconnectTitle", [appName(app)])}</AlertDialogTitle>
          <AlertDialogDescription className="flex flex-col gap-2">
            {defaults.length > 0 && (
              <span>
                {t("disconnectDefaults", [
                  formatUiList(defaults.map((action) => action.name)),
                  appName(app),
                ])}
              </span>
            )}
            {app === "maimemo" && <span>{t("maimemo.disconnectEverywhere")}</span>}
            <span>{t("disconnectKept")}</span>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              // Closed as soon as the reader confirms: Maimemo's disconnect waits for the
              // account, and a failure is told in a toast, with the card left as it was.
              onOpenChange(false)
              void changes.disconnect(app)
            }}
          >
            {t("disconnect")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** A connected app's menu: Anki's connection settings, and disconnecting. */
function ConnectedAppMenu({
  app,
  onOpenSettings,
}: {
  app: ConnectedAppId
  onOpenSettings?: () => void
}) {
  const [disconnectOpen, setDisconnectOpen] = useState(false)
  const moreActions = i18n.t("action.moreActions")
  return (
    <>
      <DisconnectDialog app={app} open={disconnectOpen} onOpenChange={setDisconnectOpen} />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`${moreActions}: ${appName(app)}`}
              title={moreActions}
            />
          }
        >
          <IconDots />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-48">
          {onOpenSettings && (
            <>
              <DropdownMenuItem onClick={onOpenSettings}>
                <IconSettings />
                {t("anki.settingsTitle")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem variant="destructive" onClick={() => setDisconnectOpen(true)}>
            <IconUnlink />
            {t("disconnect")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/** Why connecting to Anki failed, in the words its status line uses. */
function ankiProblemText(error: ConnectedAppError): string {
  if (error.reason === "permission_denied") return t("anki.permissionDenied")
  if (error.reason === "bad_key") return t("anki.badKey")
  return t("anki.notFound")
}

/**
 * AnkiConnect's address and key, out of the way: only an AnkiConnect whose
 * settings were changed needs them. They are kept once Anki answers with
 * them; until then the dialog says why it didn't.
 */
function AnkiSettingsDialog({
  open,
  onOpenChange,
  tryConnect,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  tryConnect: (url: string, secretKey: string) => Promise<ConnectedAppError | null>
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {/* Mounted while open only, so each opening starts from what is stored. */}
        <AnkiSettingsForm onDone={() => onOpenChange(false)} tryConnect={tryConnect} />
      </DialogContent>
    </Dialog>
  )
}

function AnkiSettingsForm({
  onDone,
  tryConnect,
}: {
  onDone: () => void
  tryConnect: (url: string, secretKey: string) => Promise<ConnectedAppError | null>
}) {
  const apps = useAtomValue(configFieldsAtomMap.connectedApps)
  const [url, setUrl] = useState(apps.anki.url)
  const [secretKey, setSecretKey] = useState(apps.anki.secretKey ?? "")
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const urlId = useId()
  const keyId = useId()

  const save = async () => {
    setSaving(true)
    setProblem(null)
    const error = await tryConnect(url, secretKey)
    setSaving(false)
    if (error) setProblem(ankiProblemText(error))
    else onDone()
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("anki.settingsTitle")}</DialogTitle>
        <DialogDescription>{t("anki.settingsDescription")}</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor={urlId}>{t("anki.url")}</FieldLabel>
          <Input
            id={urlId}
            value={url}
            placeholder={DEFAULT_ANKI_CONNECT_URL}
            onChange={(event) => setUrl(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={keyId}>{t("anki.key")}</FieldLabel>
          <Input
            id={keyId}
            type="password"
            autoComplete="off"
            value={secretKey}
            placeholder={t("anki.keyPlaceholder")}
            onChange={(event) => setSecretKey(event.target.value)}
          />
        </Field>
      </FieldGroup>
      {problem && <p className="text-[13px] text-warning">{problem}</p>}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>{t("cancel")}</DialogClose>
        <Button type="button" disabled={saving} onClick={() => void save()}>
          {t("anki.saveAndReconnect")}
        </Button>
      </DialogFooter>
    </>
  )
}

type AnkiProbeState =
  | { kind: "idle" }
  | { kind: "probing" }
  | { kind: "failed"; error: ConnectedAppError }

function AnkiAppCard() {
  const [apps, setApps] = useAtom(configFieldsAtomMap.connectedApps)
  const link = useCardLink("anki")
  const [probe, setProbe] = useState<AnkiProbeState>({ kind: "idle" })
  const [secretKey, setSecretKey] = useState(apps.anki.secretKey ?? "")
  const [settingsOpen, setSettingsOpen] = useState(false)
  const keyId = useId()
  const connected = apps.anki.connected

  // When the stored key changes (another device synced, or a save here), the
  // field shows it.
  const [shownKey, setShownKey] = useState(apps.anki.secretKey)
  if (shownKey !== apps.anki.secretKey) {
    setShownKey(apps.anki.secretKey)
    setSecretKey(apps.anki.secretKey ?? "")
  }

  // A link that asked to turn Anki on for an action, while Anki is connected.
  const enabledByLink = useRef(false)
  useEffect(() => {
    if (!connected || link.intent !== "enable" || !link.sourceAction || enabledByLink.current)
      return
    enabledByLink.current = true
    void link.turnOnForSource()
  }, [connected, link])

  /** Tries the address and key: kept, and Anki connected, once Anki answers with them. */
  const tryConnect = async (url: string, key: string): Promise<ConnectedAppError | null> => {
    const nextUrl = url.trim() || DEFAULT_ANKI_CONNECT_URL
    const nextKey = key.trim()
    const result = await sendMessage("probeConnectedApp", {
      app: "anki",
      url: nextUrl,
      ...(nextKey && { secretKey: nextKey }),
    }).catch((error: unknown) => ({
      ok: false as const,
      error: { kind: "unavailable" as const, reason: "unknown" as const, message: String(error) },
    }))
    if (!result.ok) return result.error
    setProbe({ kind: "idle" })
    await setApps((current) => ({
      ...current,
      anki: { connected: true, url: nextUrl, secretKey: nextKey || undefined },
    }))
    await link.turnOnForSource()
    return null
  }

  const connect = async () => {
    setProbe({ kind: "probing" })
    const error = await tryConnect(apps.anki.url, secretKey)
    if (error) setProbe({ kind: "failed", error })
  }

  const failure = probe.kind === "failed" ? probe.error : null
  const needsKey = failure?.reason === "bad_key"
  const denied = failure?.reason === "permission_denied"
  const notFound = failure !== null && !needsKey && !denied

  let status: React.ReactNode
  if (connected) status = <ConnectedStatus />
  else if (probe.kind === "probing") status = <span className="shimmer">{t("anki.probing")}</span>
  else if (failure) status = <ProblemStatus>{ankiProblemText(failure)}</ProblemStatus>
  else status = t("anki.needs")

  const control = connected ? (
    <ConnectedAppMenu app="anki" onOpenSettings={() => setSettingsOpen(true)} />
  ) : (
    <Button
      type="button"
      size="sm"
      variant={link.targeted ? "default" : "outline"}
      disabled={probe.kind === "probing"}
      onClick={() => void connect()}
    >
      {notFound || denied ? t("anki.retry") : t("connect")}
    </Button>
  )

  let detail: React.ReactNode = null
  if (!connected && notFound) {
    detail = (
      <div className="flex flex-col gap-2.5">
        <ol className="flex flex-col gap-1.5 text-[13px]">
          {[
            t("anki.stepOpen"),
            t("anki.stepInstall", [ANKI_CONNECT_ADDON_CODE]),
            t("anki.stepRestart"),
          ].map((step, index) => (
            <li key={step} className="flex items-baseline gap-2">
              <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] text-muted-foreground">
                {index + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        <button
          type="button"
          className="w-fit text-[13px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          onClick={() => setSettingsOpen(true)}
        >
          {t("anki.notDefaultAddress")}
        </button>
      </div>
    )
  } else if (!connected && needsKey) {
    detail = (
      <div className="flex max-w-sm flex-col gap-1.5">
        <label htmlFor={keyId} className="text-[13px] text-muted-foreground">
          {t("anki.keyFromSettings")}
        </label>
        <Input
          id={keyId}
          type="password"
          autoComplete="off"
          value={secretKey}
          onChange={(event) => setSecretKey(event.target.value)}
        />
      </div>
    )
  }

  return (
    <AppCard app="anki" targeted={link.targeted}>
      <AnkiSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        tryConnect={tryConnect}
      />
      <ConnectionRow
        app="anki"
        status={status}
        control={control}
        linkNote={
          !connected && link.sourceAction
            ? t("connectFor", [link.sourceAction.name, appName("anki")])
            : undefined
        }
        detail={detail}
      />
      {connected && <ConnectedAppActionRows app="anki" />}
    </AppCard>
  )
}

/**
 * Maimemo is connected on the website, once per Read Frog account: the button
 * opens the page that sends the reader to Maimemo's own authorization page.
 * The card reads the connection from the account, again whenever the reader
 * comes back to this page.
 */
function MaimemoAppCard() {
  const link = useCardLink("maimemo")
  const { data: session } = authClient.useSession()
  const connected = useMaimemoConnected({ refetchOnReturn: true })

  // A link that asked to turn Maimemo on for an action: done once Maimemo is
  // connected, at once or when the reader comes back from Maimemo's page.
  const enabledByLink = useRef(false)
  useEffect(() => {
    if (connected !== true || !link.sourceAction || enabledByLink.current) return
    enabledByLink.current = true
    void link.turnOnForSource()
  }, [connected, link])

  // A placeholder until the account answers, so a connected Maimemo never
  // flashes "Not connected".
  let status: React.ReactNode
  if (connected === undefined) status = <Skeleton className="mt-1 h-3.5 w-20" />
  else if (connected) status = <ConnectedStatus />
  else status = session?.user ? t("maimemo.connectHelp") : t("maimemo.needsAccount")

  let control: React.ReactNode = null
  if (connected === true) control = <ConnectedAppMenu app="maimemo" />
  else if (connected === false) {
    control = (
      <Button
        type="button"
        size="sm"
        variant={link.targeted ? "default" : "outline"}
        onClick={() => void openInNewTab(getMaimemoConnectUrl())}
      >
        {t("connect")}
      </Button>
    )
  }

  return (
    <AppCard app="maimemo" targeted={link.targeted}>
      <ConnectionRow
        app="maimemo"
        status={status}
        control={control}
        linkNote={
          connected === false && link.sourceAction
            ? t("connectFor", [link.sourceAction.name, appName("maimemo")])
            : undefined
        }
      />
      {connected === true && <ConnectedAppActionRows app="maimemo" />}
    </AppCard>
  )
}

/** Apps outside Read Frog the actions can save to, each connected once for every action. */
export function ConnectedAppsConfig() {
  return (
    <ConfigItem
      id={CONNECTED_APPS_SECTION_ID}
      orientation="vertical"
      title={t("title")}
      description={t("description")}
    >
      <div className="flex flex-col gap-3">
        <AnkiAppCard />
        <MaimemoAppCard />
      </div>
    </ConfigItem>
  )
}
