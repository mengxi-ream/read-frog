import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { dequal } from "dequal"
import { useAtomValue } from "jotai"
import { useState } from "react"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { configSyncLockedAtom, isLockedAction } from "@/utils/config-sync/locked"
import { isBuiltInActionId } from "@/utils/constants/custom-action"
import { findSelectionToolbarAction } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import { EntityEditor } from "../../../components/entity-editor"
import { selectedCustomActionIdAtom } from "../atoms"
import { ActionEditor, BuiltInActionEditor, CustomActionEditor } from "./action-editor"
import { ActionEditorTabs } from "./editor-tabs"
import { SaveToTab } from "./save-to-tab"

export function CustomActionConfigForm() {
  const selectionToolbarConfig = useAtomValue(configFieldsAtomMap.selectionToolbar)
  const selectedCustomActionId = useAtomValue(selectedCustomActionIdAtom)
  const lockedRecords = useAtomValue(configSyncLockedAtom)
  const currentAction = selectedCustomActionId
    ? findSelectionToolbarAction(selectionToolbarConfig, selectedCustomActionId)
    : undefined

  const [lastAction, setLastAction] = useState<SelectionToolbarCustomAction | undefined>(undefined)
  if (currentAction && !dequal(currentAction, lastAction)) setLastAction(currentAction)
  const selectedAction =
    currentAction ?? (lastAction?.id === selectedCustomActionId ? lastAction : undefined)
  if (!selectedAction) {
    return (
      <EntityEditor.Empty>
        {selectionToolbarConfig.customActions.length === 0
          ? i18n.t("options.selectionToolbar.customActions.empty")
          : i18n.t("options.selectionToolbar.customActions.edit")}
      </EntityEditor.Empty>
    )
  }

  // Made or changed by a newer version on another device: not editable here.
  if (isLockedAction(lockedRecords, selectedAction.id)) {
    return <EntityEditor.Empty>{i18n.t("configSync.lockedDescription")}</EntityEditor.Empty>
  }

  // Force remount per action to avoid transient undefined field states during selection switches.
  if (isBuiltInActionId(selectedAction.id)) {
    return <BuiltInEditor key={selectedAction.id} action={selectedAction} />
  }

  return <EditableActionEditor key={selectedAction.id} action={selectedAction} />
}

// A built-in action is read-only but for its provider and where it saves: its
// Notebase connection, its Anki and Maimemo settings and which of them is the
// default. "Customize" makes an editable copy, and Chat one that takes its place.
function BuiltInEditor({ action }: { action: SelectionToolbarCustomAction }) {
  return (
    <BuiltInActionEditor.Provider action={action}>
      <ActionEditor.Form>
        <EntityEditor.Root>
          <ActionEditorTabs
            config={
              <EntityEditor.Body>
                <ActionEditor.NameField readOnly>
                  <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
                    <ActionEditor.CustomizeButton />
                    <ActionEditor.ChatButton />
                  </div>
                </ActionEditor.NameField>
                <ActionEditor.IconField readOnly />
                <ActionEditor.ProviderField />
                <ActionEditor.SystemPromptField readOnly />
                <ActionEditor.PromptField readOnly />
                <ActionEditor.OutputSchema.ReadOnly />
                <ActionEditor.Layout.ReadOnly />
              </EntityEditor.Body>
            }
            save={<SaveToTab notebase={<ActionEditor.NotebaseConnectionField variant="tab" />} />}
          />
        </EntityEditor.Root>
      </ActionEditor.Form>
    </BuiltInActionEditor.Provider>
  )
}

function EditableActionEditor({ action }: { action: SelectionToolbarCustomAction }) {
  return (
    <CustomActionEditor.Provider action={action}>
      <ActionEditor.Form>
        <EntityEditor.Root>
          <ActionEditorTabs
            config={
              <EntityEditor.Body>
                <ActionEditor.NameField>
                  <ActionEditor.AiHelpButton />
                </ActionEditor.NameField>
                <ActionEditor.IconField />
                <ActionEditor.ProviderField />
                <ActionEditor.SystemPromptField />
                <ActionEditor.PromptField />
                <ActionEditor.OutputSchema.Editable />
                <ActionEditor.Layout.Editable />
              </EntityEditor.Body>
            }
            save={<SaveToTab notebase={<ActionEditor.NotebaseConnectionField variant="tab" />} />}
          />
          <EntityEditor.Footer>
            <div className="flex flex-wrap gap-2">
              <ActionEditor.DuplicateButton />
              <ActionEditor.CopyPromptButton />
            </div>
            <ActionEditor.DeleteButton />
          </EntityEditor.Footer>
        </EntityEditor.Root>
      </ActionEditor.Form>
    </CustomActionEditor.Provider>
  )
}
