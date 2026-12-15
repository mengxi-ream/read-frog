import type { ConnectedAppId } from "@/types/config/connected-apps"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { IconChevronRight } from "@tabler/icons-react"
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai"
import { useState } from "react"
import { Badge } from "@/components/ui/base-ui/badge"
import { Button } from "@/components/ui/base-ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/base-ui/select"
import { Switch } from "@/components/ui/base-ui/switch"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import {
  getUndecidedAnkiFieldIds,
  resolveMaimemoWordField,
} from "@/utils/connected-apps/action-settings"
import { getSelectionToolbarActions } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import {
  customActionEditorTabAtom,
  justEnabledAppAtom,
  saveToCardsOpenAtom,
  selectedCustomActionIdAtom,
} from "../atoms"
import { useConnectedAppChanges } from "./use-connected-apps"

function t(key: string, substitutions?: string[]) {
  const translate = i18n.t as (key: string, substitutions?: string[]) => string
  return translate(`connectedApps.settings.${key}`, substitutions)
}

function summary(action: SelectionToolbarCustomAction, app: ConnectedAppId): string {
  if (app === "anki" && action.anki) {
    return action.anki.createdModelFields
      ? t("anki.rowSummaryCreated", [action.anki.deckName, action.anki.modelName])
      : t("anki.rowSummary", [action.anki.deckName, action.anki.modelName])
  }
  const field = resolveMaimemoWordField(action, action.maimemo)
  return t("maimemo.rowSummary", [action.maimemo?.notepadTitle ?? "", field?.name ?? ""])
}

/** Opens the action's "Save to" tab with the app's card open, and brings the editor into view. */
function useOpenSaveTab() {
  const store = useStore()
  const setSelected = useSetAtom(selectedCustomActionIdAtom)
  return (actionId: string, app: ConnectedAppId) => {
    void setSelected(actionId).then((proceeded) => {
      if (!proceeded) return
      store.set(customActionEditorTabAtom, "save")
      store.set(saveToCardsOpenAtom, (open) => ({ ...open, [app]: true }))
      document.getElementById("custom-actions")?.scrollIntoView({ behavior: "smooth" })
    })
  }
}

function ActionRow({ action, app }: { action: SelectionToolbarCustomAction; app: ConnectedAppId }) {
  const changes = useConnectedAppChanges()
  const openSaveTab = useOpenSaveTab()
  const [justEnabled, setJustEnabled] = useAtom(justEnabledAppAtom)
  // Maimemo on an action with no word field: on once a field is picked.
  const [pickingWordField, setPickingWordField] = useState(false)
  const settings = app === "anki" ? action.anki : action.maimemo
  const enabled = settings?.enabled === true
  const isJustEnabled = justEnabled?.app === app && justEnabled.actionId === action.id
  const waitingForWordField = pickingWordField || (isJustEnabled && !enabled)
  const undecided =
    app === "anki" && action.anki && enabled ? getUndecidedAnkiFieldIds(action, action.anki) : []

  const handleCheckedChange = (checked: boolean) => {
    if (isJustEnabled) setJustEnabled(null)
    if (!checked) {
      setPickingWordField(false)
      void changes.turnOff(action.id, app)
      return
    }
    void changes.turnOn(action.id, app).then((on) => {
      if (!on) setPickingWordField(true)
    })
  }

  return (
    <div
      data-action-id={action.id}
      className={cn(
        "flex flex-col gap-1 rounded-lg px-3 py-2",
        (isJustEnabled || waitingForWordField) && "bg-accent/8",
      )}
    >
      <div className="flex items-center gap-2">
        <span className="min-w-0 truncate text-sm">{action.name}</span>
        {isJustEnabled && (
          <Badge variant="accent" size="sm">
            {t("justEnabled")}
          </Badge>
        )}
        {undecided.length > 0 && (
          <Badge variant="secondary" size="sm" className="bg-warning/15 text-warning">
            {t("undecided", [String(undecided.length)])}
          </Badge>
        )}
        <Switch
          className="ml-auto"
          checked={enabled || waitingForWordField}
          onCheckedChange={handleCheckedChange}
          aria-label={action.name}
        />
      </div>
      {waitingForWordField && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">{t("maimemo.pickWordField")}</span>
          <Select<string | null>
            value={null}
            items={action.outputSchema.map((field) => ({ value: field.id, label: field.name }))}
            onValueChange={(fieldId) => {
              if (!fieldId) return
              void changes.turnOn(action.id, "maimemo", fieldId).then((on) => {
                if (on) setPickingWordField(false)
              })
            }}
          >
            <SelectTrigger size="sm" className="w-full border-warning text-warning">
              <SelectValue placeholder={t("maimemo.pickWordFieldPlaceholder")} />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {action.outputSchema.map((field) => (
                  <SelectItem key={field.id} value={field.id}>
                    {field.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      )}
      {enabled && (
        <>
          <span className="truncate text-xs text-muted-foreground">{summary(action, app)}</span>
          <div className="flex flex-wrap items-center gap-x-3 text-xs">
            {isJustEnabled && (
              <Button
                type="button"
                variant="link"
                size="xs"
                className="h-auto px-0 text-foreground"
                onClick={() => {
                  setJustEnabled(null)
                  void changes.turnOff(action.id, app)
                }}
              >
                {t("undo")}
              </Button>
            )}
            {action.saveDestination === app ? (
              <span className="text-muted-foreground">{t("isDefault")}</span>
            ) : (
              <Button
                type="button"
                variant="link"
                size="xs"
                className="h-auto px-0 text-foreground"
                onClick={() => void changes.setDefault(action.id, app)}
              >
                {t("setDefault")}
              </Button>
            )}
            <Button
              type="button"
              variant="link"
              size="xs"
              className="h-auto gap-0 px-0 text-foreground"
              onClick={() => openSaveTab(action.id, app)}
            >
              {t("adjust")}
              <IconChevronRight className="size-3!" />
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

/** Every action, each with its switch for the app: the same one its "Save to" tab has. */
export function ConnectedAppActionRows({ app }: { app: ConnectedAppId }) {
  const selectionToolbar = useAtomValue(configFieldsAtomMap.selectionToolbar)
  const actions = getSelectionToolbarActions(selectionToolbar)
  return (
    <div className="flex flex-col gap-1">
      <span className="px-3 text-xs font-medium text-muted-foreground">
        {t(`${app}.actionsTitle`)}
      </span>
      {actions.map((action) => (
        <ActionRow key={action.id} action={action} app={app} />
      ))}
      <p className="px-3 pt-1 text-xs text-muted-foreground">{t(`${app}.actionsHint`)}</p>
    </div>
  )
}
