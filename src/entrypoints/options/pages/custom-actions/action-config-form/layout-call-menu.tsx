import type { LiquidCodeEditorHandle } from "@/components/ui/liquid-code-editor"
import type { SelectionToolbarCustomActionOutputField } from "@/types/config/selection-toolbar"
import type { CustomActionFunctionName } from "@/utils/layout-host/functions"
import { formatFieldRef } from "@read-frog/layout-engine/contract"
import {
  IconBolt,
  IconBookmarkPlus,
  IconChevronDown,
  IconDatabaseSearch,
  IconGauge,
} from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import { useState } from "react"
import { SaveDestinationIcon } from "@/components/connected-app-icon"
import { Button } from "@/components/ui/base-ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/base-ui/dropdown-menu"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import {
  BUILT_IN_DICTIONARY_ACTION_ID,
  isSelectionOutputField,
} from "@/utils/constants/custom-action"
import { getSelectionToolbarActions } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import {
  buildActionSaveSnippet,
  buildAnkiSnippet,
  buildMaimemoSnippet,
  buildVocabProfileSnippet,
  freeSaveGroup,
  saveListStylesToPrepend,
} from "@/utils/layout-calls/snippets"
import { LayoutCallDialog, tCalls } from "./layout-call-dialog"

type Field = SelectionToolbarCustomActionOutputField

function MenuItem({
  icon,
  label,
  fn,
  onClick,
}: {
  icon: React.ReactNode
  label: string
  /** The function the item writes a call to, shown as the layout spells it. */
  fn: CustomActionFunctionName
  onClick: () => void
}) {
  return (
    <DropdownMenuItem onClick={onClick}>
      {icon}
      <span className="truncate">{label}</span>
      <code className="ml-auto pl-6 font-mono text-xs text-muted-foreground">{fn}</code>
    </DropdownMenuItem>
  )
}

/**
 * The layout toolbar's menu of what a layout can have Read Frog do: save
 * somewhere on a press, or read something to show. Each item writes the call
 * at the cursor; the Notebase's ask which one, and which columns, first.
 */
export function LayoutCallMenu({
  source,
  outputSchema,
  sampleValues,
  editor,
}: {
  source: string
  outputSchema: Field[]
  /** The preview's sample answer, by field name. */
  sampleValues: Readonly<Record<string, string>>
  editor: React.RefObject<LiquidCodeEditorHandle | null>
}) {
  const [dialog, setDialog] = useState<"add" | "find" | null>(null)
  const selectionToolbar = useAtomValue(configFieldsAtomMap.selectionToolbar)

  // What a snippet saves until the reader says otherwise: the first fields the
  // model writes, and the selected text.
  const [first, second] = outputSchema
    .filter((field) => !isSelectionOutputField(field))
    .map((field) => formatFieldRef(field.name))
  const word = first ?? "ctx.selection"
  const muted = "text-muted-foreground"

  const insertMaimemo = () => {
    // A notepad is named by an id only Maimemo knows: the one an action
    // already saves to, when there is one.
    const notepadId = getSelectionToolbarActions(selectionToolbar).find(
      (action) => action.maimemo?.notepadId,
    )?.maimemo?.notepadId
    editor.current?.insert(
      `${notepadId ? "" : `{% # ${tCalls("maimemoHint")} %}\n`}${buildMaimemoSnippet(notepadId ?? "", word)}`,
    )
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" variant="outline" size="xs" />}>
          <IconBolt />
          {tCalls("menu")}
          <IconChevronDown className="opacity-60" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-auto min-w-64">
          <DropdownMenuGroup>
            <DropdownMenuLabel>{tCalls("menuSave")}</DropdownMenuLabel>
            <MenuItem
              icon={<SaveDestinationIcon destination="notebase" />}
              label={i18n.t("connectedApps.names.notebase")}
              fn="notebase.add"
              onClick={() => setDialog("add")}
            />
            <MenuItem
              icon={<SaveDestinationIcon destination="anki" />}
              label={i18n.t("connectedApps.names.anki")}
              fn="anki.add"
              onClick={() =>
                editor.current?.insert(
                  buildAnkiSnippet(i18n.t("name"), "Basic", [
                    { ankiField: "Front", expression: word },
                    { ankiField: "Back", expression: second ?? "ctx.selection" },
                  ]),
                )
              }
            />
            <MenuItem
              icon={<SaveDestinationIcon destination="maimemo" />}
              label={i18n.t("connectedApps.names.maimemo")}
              fn="maimemo.add"
              onClick={insertMaimemo}
            />
            <MenuItem
              icon={<IconBookmarkPlus className={muted} />}
              label={tCalls("fnFollowAction")}
              fn="action.save"
              onClick={() =>
                editor.current?.insert(
                  buildActionSaveSnippet(BUILT_IN_DICTIONARY_ACTION_ID, [
                    { fieldId: `${BUILT_IN_DICTIONARY_ACTION_ID}-term`, expression: word },
                    ...(second
                      ? [
                          {
                            fieldId: `${BUILT_IN_DICTIONARY_ACTION_ID}-definition`,
                            expression: second,
                          },
                        ]
                      : []),
                    {
                      fieldId: `${BUILT_IN_DICTIONARY_ACTION_ID}-context`,
                      expression: "ctx.selection",
                    },
                  ]),
                )
              }
            />
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>{tCalls("menuRead")}</DropdownMenuLabel>
            <MenuItem
              icon={<IconGauge className={muted} />}
              label={tCalls("fnLevel")}
              fn="vocab.profile"
              onClick={() =>
                editor.current?.insert(buildVocabProfileSnippet("en", tCalls("levelLabel")))
              }
            />
            <MenuItem
              icon={<IconDatabaseSearch className={muted} />}
              label={tCalls("fnSavedBefore")}
              fn="notebase.find"
              onClick={() => setDialog("find")}
            />
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog && (
        <LayoutCallDialog
          mode={dialog}
          open
          onOpenChange={(open) => {
            if (!open) setDialog(null)
          }}
          outputSchema={outputSchema}
          sampleValues={sampleValues}
          group={freeSaveGroup(source)}
          onInsert={(snippet) =>
            editor.current?.insert(snippet, { prepend: saveListStylesToPrepend(source) })
          }
        />
      )}
    </>
  )
}
