import type { ConnectedAppId } from "@/types/config/connected-apps"
import type { ConnectedAppError } from "@/utils/connected-apps/types"
import { IconChevronDown } from "@tabler/icons-react"
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai"
import { useEffect, useRef, useState } from "react"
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
  AlertDialogTrigger,
} from "@/components/ui/base-ui/alert-dialog"
import { Button } from "@/components/ui/base-ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/base-ui/collapsible"
import { Input } from "@/components/ui/base-ui/input"
import { DEFAULT_ANKI_CONNECT_URL } from "@/types/config/connected-apps"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { isConnectedAppConnected } from "@/utils/connected-apps/action-settings"
import { findSelectionToolbarAction, getSelectionToolbarActions } from "@/utils/custom-actions"
import { formatUiList, i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { CONNECTED_APPS_SECTION_ID, getConnectedAppCardId } from "@/utils/navigation"
import { cn } from "@/utils/styles/utils"
import { ConfigItem } from "../../../components/config-item"
import { connectedAppLinkAtom, justEnabledAppAtom } from "../atoms"
import { ConnectedAppActionRows } from "./action-rows"
import { useConnectedAppChanges } from "./use-connected-apps"

function t(key: string, substitutions?: string[]) {
  const translate = i18n.t as (key: string, substitutions?: string[]) => string
  return translate(`connectedApps.settings.${key}`, substitutions)
}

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

  /** Turns the app on for the action the link came from, and marks it so the reader can undo it. */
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

function CardHeader({
  app,
  status,
  statusTone = "muted",
  children,
}: {
  app: ConnectedAppId
  status: string
  statusTone?: "muted" | "warning"
  children?: React.ReactNode
}) {
  return (
    <div className="flex items-center gap-3">
      <SaveDestinationIcon destination={app} className="size-7 rounded-md" />
      <div className="flex min-w-0 flex-col">
        <span className="text-sm font-medium">{i18n.t(`connectedApps.names.${app}`)}</span>
        <span
          className={cn(
            "truncate text-xs",
            statusTone === "warning" ? "text-warning" : "text-muted-foreground",
          )}
        >
          {status}
        </span>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">{children}</div>
    </div>
  )
}

function DisconnectButton({ app }: { app: ConnectedAppId }) {
  const changes = useConnectedAppChanges()
  const selectionToolbar = useAtomValue(configFieldsAtomMap.selectionToolbar)
  const defaults = getSelectionToolbarActions(selectionToolbar).filter(
    (action) => action.saveDestination === app,
  )
  const appName = i18n.t(`connectedApps.names.${app}`)
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button type="button" variant="outline" size="sm" />}>
        {t("disconnect")}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("disconnectTitle", [appName])}</AlertDialogTitle>
          <AlertDialogDescription className="flex flex-col gap-2">
            {defaults.length > 0 && (
              <span>
                {t("disconnectDefaults", [
                  formatUiList(defaults.map((action) => action.name)),
                  appName,
                ])}
              </span>
            )}
            <span>{t("disconnectKept")}</span>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={() => void changes.disconnect(app)}>
            {t("disconnect")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function ConnectForNote({ actionName, app }: { actionName: string; app: ConnectedAppId }) {
  return (
    <p className="rounded-lg bg-accent/8 px-3 py-2 text-xs">
      {t("connectFor", [actionName, i18n.t(`connectedApps.names.${app}`)])}
    </p>
  )
}

function cardClassName(targeted: boolean) {
  return cn(
    "flex scroll-mt-8 flex-col gap-3 rounded-xl border bg-card p-4 transition-shadow",
    targeted && "ring-2 ring-accent/40",
  )
}

type AnkiProbeState =
  | { kind: "idle" }
  | { kind: "probing" }
  | { kind: "failed"; error: ConnectedAppError }

function ankiProblem(error: ConnectedAppError): string | null {
  if (error.reason === "permission_denied") return t("anki.permissionDenied")
  if (error.reason === "bad_key") return t("anki.badKey")
  return null
}

function AnkiAppCard() {
  const [apps, setApps] = useAtom(configFieldsAtomMap.connectedApps)
  const link = useCardLink("anki")
  const [probe, setProbe] = useState<AnkiProbeState>({ kind: "idle" })
  const [url, setUrl] = useState(apps.anki.url)
  const [secretKey, setSecretKey] = useState(apps.anki.secretKey ?? "")
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const connected = apps.anki.connected

  // When the stored address or key changes (another device synced, or a save
  // here), the fields show it.
  const [shownStored, setShownStored] = useState(apps.anki)
  if (shownStored.url !== apps.anki.url || shownStored.secretKey !== apps.anki.secretKey) {
    setShownStored(apps.anki)
    setUrl(apps.anki.url)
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

  const saveConnection = (patch: { url?: string; secretKey?: string }) => {
    const nextUrl = (patch.url ?? url).trim() || DEFAULT_ANKI_CONNECT_URL
    const nextKey = (patch.secretKey ?? secretKey).trim()
    void setApps((current) => ({
      ...current,
      anki: { ...current.anki, url: nextUrl, secretKey: nextKey || undefined },
    }))
  }

  const connect = async () => {
    setProbe({ kind: "probing" })
    const nextUrl = url.trim() || DEFAULT_ANKI_CONNECT_URL
    const nextKey = secretKey.trim()
    const result = await sendMessage("probeConnectedApp", {
      app: "anki",
      url: nextUrl,
      ...(nextKey && { secretKey: nextKey }),
    }).catch((error: unknown) => ({
      ok: false as const,
      error: { kind: "unavailable" as const, reason: "unknown" as const, message: String(error) },
    }))
    if (!result.ok) {
      setProbe({ kind: "failed", error: result.error })
      if (result.error.reason === "bad_key") setAdvancedOpen(true)
      return
    }
    setProbe({ kind: "idle" })
    await setApps((current) => ({
      ...current,
      anki: { connected: true, url: nextUrl, secretKey: nextKey || undefined },
    }))
    await link.turnOnForSource()
  }

  const notFound = probe.kind === "failed" && probe.error.kind === "unavailable"
  const problem = probe.kind === "failed" ? ankiProblem(probe.error) : null
  const status = connected ? t("anki.connected") : notFound ? t("anki.notFound") : t("notConnected")

  return (
    <div id={getConnectedAppCardId("anki")} className={cardClassName(link.targeted)}>
      <CardHeader app="anki" status={status} statusTone={notFound ? "warning" : "muted"}>
        {connected ? (
          <DisconnectButton app="anki" />
        ) : (
          <Button
            type="button"
            size="sm"
            variant={link.targeted || notFound ? "default" : "outline"}
            disabled={probe.kind === "probing"}
            onClick={() => void connect()}
          >
            {notFound ? t("anki.retry") : t("connect")}
          </Button>
        )}
      </CardHeader>

      {!connected && link.sourceAction && (
        <ConnectForNote actionName={link.sourceAction.name} app="anki" />
      )}
      {!connected && !notFound && (
        <p className="text-xs text-muted-foreground">{t("anki.needs")}</p>
      )}
      {!connected && notFound && (
        <ol className="flex flex-col gap-1.5 text-xs">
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
      )}
      {!connected && problem && <p className="text-xs text-warning">{problem}</p>}

      {connected && <ConnectedAppActionRows app="anki" />}

      <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
        <CollapsibleTrigger className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          {t("anki.advanced")}
          <IconChevronDown
            className={cn("size-3 transition-transform", advancedOpen && "rotate-180")}
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="grid gap-3 pt-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("anki.url")}
            <Input
              value={url}
              placeholder={DEFAULT_ANKI_CONNECT_URL}
              onChange={(event) => setUrl(event.target.value)}
              onBlur={() => saveConnection({ url })}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("anki.key")}
            <Input
              type="password"
              autoComplete="off"
              value={secretKey}
              onChange={(event) => setSecretKey(event.target.value)}
              onBlur={() => saveConnection({ secretKey })}
            />
          </label>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

function maimemoProblem(error: ConnectedAppError): string {
  if (error.kind === "needs_setup") return t("maimemo.badToken")
  if (error.kind === "unavailable") return t("maimemo.unavailable")
  return error.message ?? t("maimemo.unavailable")
}

function MaimemoAppCard() {
  const [apps, setApps] = useAtom(configFieldsAtomMap.connectedApps)
  const link = useCardLink("maimemo")
  const [token, setToken] = useState("")
  const [probing, setProbing] = useState(false)
  const [error, setError] = useState<ConnectedAppError | null>(null)
  const connected = isConnectedAppConnected(apps, "maimemo")

  const enabledByLink = useRef(false)
  useEffect(() => {
    if (!connected || link.intent !== "enable" || !link.sourceAction || enabledByLink.current)
      return
    enabledByLink.current = true
    void link.turnOnForSource()
  }, [connected, link])

  const connect = async () => {
    const value = token.trim()
    if (!value) return
    setProbing(true)
    setError(null)
    const result = await sendMessage("probeConnectedApp", { app: "maimemo", token: value }).catch(
      (failure: unknown) => ({
        ok: false as const,
        error: {
          kind: "unavailable" as const,
          reason: "unknown" as const,
          message: String(failure),
        },
      }),
    )
    setProbing(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setToken("")
    await setApps((current) => ({ ...current, maimemo: { token: value } }))
    await link.turnOnForSource()
  }

  return (
    <div id={getConnectedAppCardId("maimemo")} className={cardClassName(link.targeted)}>
      <CardHeader app="maimemo" status={connected ? t("maimemo.connected") : t("notConnected")}>
        {connected && <DisconnectButton app="maimemo" />}
      </CardHeader>
      {!connected && link.sourceAction && (
        <ConnectForNote actionName={link.sourceAction.name} app="maimemo" />
      )}
      {!connected && (
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            <Input
              type="password"
              autoComplete="off"
              value={token}
              placeholder={t("maimemo.tokenPlaceholder")}
              aria-label={t("maimemo.tokenPlaceholder")}
              onChange={(event) => setToken(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void connect()
              }}
            />
            <Button
              type="button"
              size="sm"
              className="h-8"
              disabled={probing || !token.trim()}
              onClick={() => void connect()}
            >
              {t("connect")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t("maimemo.tokenHelp")}</p>
          {error && <p className="text-xs text-warning">{maimemoProblem(error)}</p>}
        </div>
      )}
      {connected && <ConnectedAppActionRows app="maimemo" />}
    </div>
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
      <div className="grid gap-4 lg:grid-cols-2">
        <AnkiAppCard />
        <MaimemoAppCard />
      </div>
    </ConfigItem>
  )
}
