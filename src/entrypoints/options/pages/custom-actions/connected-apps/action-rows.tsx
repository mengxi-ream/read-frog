import type { ConnectedAppId } from "@/types/config/connected-apps"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { AnkiSetupProblem } from "@/utils/connected-apps/action-settings"
import { IconDots } from "@tabler/icons-react"
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai"
import { useState } from "react"
import { Badge } from "@/components/ui/base-ui/badge"
import { Button } from "@/components/ui/base-ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/base-ui/dropdown-menu"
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
  getAnkiSetupProblem,
  getAnkiSourceFieldName,
  getMaimemoWordFieldChoices,
  resolveMaimemoWordField,
} from "@/utils/connected-apps/action-settings"
import { getSelectionToolbarActions } from "@/utils/custom-actions"
import { formatUiList, i18n } from "@/utils/i18n"
import { getSaveToCardId } from "@/utils/navigation"
import { cn } from "@/utils/styles/utils"
import { scrollToSectionWhenReady } from "../../../command-palette/section-scroll"
import { SELECT_CONTENT_PROPS } from "../../../components/select-content-props"
import {
  customActionEditorTabAtom,
  justEnabledAppAtom,
  saveToCardsOpenAtom,
  selectedCustomActionIdAtom,
} from "../atoms"
import { StatusDot } from "./status-dot"
import {
  getAnkiDefaultNames,
  useConnectedAppChanges,
  useConnectedAppNames,
} from "./use-connected-apps"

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

/** Opens the action's "Save to" tab with the app's card open, and brings the card into view. */
function useOpenSaveTab() {
  const store = useStore()
  const setSelected = useSetAtom(selectedCustomActionIdAtom)
  return (actionId: string, app: ConnectedAppId) => {
    void setSelected(actionId).then((proceeded) => {
      if (!proceeded) return
      store.set(customActionEditorTabAtom, "save")
      store.set(saveToCardsOpenAtom, (open) => ({ ...open, [app]: true }))
      // Another action's editor replaces the one shown: looked for once it has drawn.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => void scrollToSectionWhenReady(getSaveToCardId(app)))
      })
    })
  }
}

/**
 * What stops the action's notes reaching Anki as the reader expects. The
 * fields of a note type of the reader's own come from Anki, which is
 * connected wherever these rows show.
 */
function useAnkiProblem(
  action: SelectionToolbarCustomAction,
  active: boolean,
): AnkiSetupProblem | null {
  const anki = active ? action.anki : undefined
  const ownModel = anki && !anki.createdModelFields ? anki.modelName : null
  const modelFields = useConnectedAppNames(
    { app: "anki", query: "modelFields", modelName: ownModel ?? "" },
    ownModel !== null,
  )
  return anki ? getAnkiSetupProblem(action, anki, modelFields.data ?? null) : null
}

/** The problem in one line; with many fields, their names are kept for a tooltip. */
function ankiProblemLine(action: SelectionToolbarCustomAction, problem: AnkiSetupProblem) {
  if (problem.kind === "first_field_empty") {
    return {
      text: problem.firstField
        ? t("anki.problemFirstFieldEmpty", [problem.firstField])
        : t("anki.problemNothingMapped"),
    }
  }
  if (problem.kind === "field_missing") {
    return { text: t("anki.problemFieldMissing", [problem.ankiField]) }
  }
  const { originFieldName } = getAnkiDefaultNames(action.name)
  const names = formatUiList(
    problem.fieldIds.map((fieldId) => getAnkiSourceFieldName(action, fieldId, originFieldName)),
  )
  return problem.fieldIds.length > 2
    ? { text: t("anki.problemUndecidedCount", [String(problem.fieldIds.length)]), title: names }
    : { text: t("anki.problemUndecided", [names]) }
}

function WordFieldSelect({
  action,
  onPick,
}: {
  action: SelectionToolbarCustomAction
  onPick: (fieldId: string) => void
}) {
  const items = getMaimemoWordFieldChoices(action).map((field) => ({
    value: field.id,
    label: field.name,
  }))
  return (
    <Select<string | null>
      value={null}
      items={items}
      onValueChange={(fieldId) => fieldId && onPick(fieldId)}
    >
      <SelectTrigger size="sm" className="w-36" aria-label={t("maimemo.pickWordField")}>
        <SelectValue placeholder={t("maimemo.pickWordFieldPlaceholder")} />
      </SelectTrigger>
      <SelectContent {...SELECT_CONTENT_PROPS}>
        <SelectGroup>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

function RowMenu({
  action,
  app,
  isDefault,
  ankiProblem,
  onAdjust,
}: {
  action: SelectionToolbarCustomAction
  app: ConnectedAppId
  isDefault: boolean
  ankiProblem: AnkiSetupProblem | null
  onAdjust: () => void
}) {
  const changes = useConnectedAppChanges()
  const moreActions = i18n.t("action.moreActions")
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`${moreActions}: ${action.name}`}
            title={moreActions}
          />
        }
      >
        <IconDots />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48">
        <DropdownMenuItem
          disabled={isDefault}
          onClick={() => void changes.setDefault(action.id, app)}
        >
          {t("setDefault")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onAdjust}>{t("adjustInSaveTo")}</DropdownMenuItem>
        {ankiProblem?.kind === "undecided" && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void changes.skipUndecidedAnki(action.id)}>
              {ankiProblem.fieldIds.length > 1
                ? t("anki.skipUndecidedMany")
                : t("anki.skipUndecidedOne")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * One action, with its switch for the app: the same one its "Save to" tab
 * has. When the app can't save the action's results as the reader expects,
 * the line under the name says so in place of the summary, and the row offers
 * the fix: a button to Anki's field mapping or to Maimemo's notepad picker in
 * the "Save to" tab, or Maimemo's word field right here.
 */
function ActionRow({ action, app }: { action: SelectionToolbarCustomAction; app: ConnectedAppId }) {
  const changes = useConnectedAppChanges()
  const openSaveTab = useOpenSaveTab()
  const [justEnabled, setJustEnabled] = useAtom(justEnabledAppAtom)
  // Maimemo on an action with no word field: on once a field is picked.
  const [pickingWordField, setPickingWordField] = useState(false)
  const settings = app === "anki" ? action.anki : action.maimemo
  const enabled = settings?.enabled === true
  const isJustEnabled = justEnabled?.app === app && justEnabled.actionId === action.id
  const noWordField = app === "maimemo" && resolveMaimemoWordField(action, action.maimemo) === null
  // Asked to turn on, here or by a link, and still off for want of a word
  // field. Read from the settings, not from what the turn-on said: Maimemo
  // may have been turned on or off elsewhere since.
  const waitingForWordField = (pickingWordField || isJustEnabled) && !enabled && noWordField
  // On, but the field it took the word from is gone: nothing saves until another is picked.
  const wordFieldGone = enabled && noWordField
  const needsWordField = waitingForWordField || wordFieldGone
  // On with no notepad: Maimemo made no more, and the reader picks one of theirs.
  const needsNotepad =
    app === "maimemo" && enabled && !needsWordField && action.maimemo?.notepadId === undefined
  const ankiProblem = useAnkiProblem(action, app === "anki" && enabled)
  const isDefault = enabled && action.saveDestination === app

  const handleCheckedChange = (checked: boolean) => {
    if (isJustEnabled) setJustEnabled(null)
    if (!checked) {
      setPickingWordField(false)
      void changes.turnOff(action.id, app)
      return
    }
    void changes.turnOn(action.id, app).then((state) => {
      if (state === "needs_word_field") setPickingWordField(true)
    })
  }

  const pickWordField = (fieldId: string) => {
    void changes.turnOn(action.id, "maimemo", fieldId).then((state) => {
      if (state === "on") setPickingWordField(false)
    })
  }

  const problem = ankiProblem
    ? ankiProblemLine(action, ankiProblem)
    : needsWordField
      ? { text: t("maimemo.problemNoWordField") }
      : needsNotepad
        ? { text: t("maimemo.problemNoNotepad") }
        : null

  return (
    <div
      data-action-id={action.id}
      className={cn(
        "-mx-2 flex min-h-11 items-center gap-3 rounded-lg px-2 py-1.5",
        isJustEnabled && "bg-muted",
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm">{action.name}</span>
          {isDefault && (
            <Badge variant="secondary" size="sm">
              {t("defaultBadge")}
            </Badge>
          )}
        </span>
        {problem ? (
          <span
            className="flex min-w-0 items-center gap-1.5 text-[13px] leading-[18px]"
            title={problem.title}
          >
            <StatusDot tone="warning" />
            {/* A line can open on a field's name in 「」: no gap after the dot. */}
            <span className="truncate [text-spacing-trim:trim-start]">{problem.text}</span>
          </span>
        ) : (
          enabled && (
            <span className="truncate text-[13px] leading-[18px] text-muted-foreground">
              {summary(action, app)}
            </span>
          )
        )}
      </div>
      {ankiProblem && (
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => openSaveTab(action.id, "anki")}
        >
          {t("anki.fixMapping")}
        </Button>
      )}
      {needsWordField && <WordFieldSelect action={action} onPick={pickWordField} />}
      {needsNotepad && (
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => openSaveTab(action.id, "maimemo")}
        >
          {t("maimemo.pickNotepad")}
        </Button>
      )}
      {enabled && (
        <RowMenu
          action={action}
          app={app}
          isDefault={isDefault}
          ankiProblem={ankiProblem}
          onAdjust={() => openSaveTab(action.id, app)}
        />
      )}
      <Switch
        checked={enabled || waitingForWordField}
        onCheckedChange={handleCheckedChange}
        aria-label={action.name}
      />
    </div>
  )
}

/** Every action, each with its switch for the app, under what the switches do. */
export function ConnectedAppActionRows({ app }: { app: ConnectedAppId }) {
  const selectionToolbar = useAtomValue(configFieldsAtomMap.selectionToolbar)
  const actions = getSelectionToolbarActions(selectionToolbar)
  return (
    <div className="flex flex-col border-t pt-3">
      <div className="flex flex-col gap-0.5 pb-1">
        <span className="text-[13px] leading-[18px] font-medium">{t(`${app}.actionsTitle`)}</span>
        <span className="text-[13px] leading-[18px] text-muted-foreground">
          {t(`${app}.actionsHint`)}
        </span>
      </div>
      {actions.map((action) => (
        <ActionRow key={action.id} action={action} app={app} />
      ))}
    </div>
  )
}
