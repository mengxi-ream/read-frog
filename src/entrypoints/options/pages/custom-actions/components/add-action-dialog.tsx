import type { CustomActionTemplate } from "@/utils/constants/custom-action-templates"
import { IconMessageCircle } from "@tabler/icons-react"
import { Icon } from "@/components/icon"
import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/base-ui/dialog"
import { CUSTOM_ACTION_TEMPLATES } from "@/utils/constants/custom-action-templates"
import { i18n } from "@/utils/i18n"

function tTemplateKey(key: string) {
  return i18n.t(key as never)
}

export function AddActionDialog({
  onSelect,
  onDescribe,
}: {
  onSelect: (template: CustomActionTemplate) => void
  /** Opens Chat, to say what the action should do. Missing where Chat can't open. */
  onDescribe?: () => void
}) {
  return (
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>
          {i18n.t("options.selectionToolbar.customActions.templates.dialogTitle")}
        </DialogTitle>
        <DialogDescription>
          {i18n.t("options.selectionToolbar.customActions.templates.dialogDescription")}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        {onDescribe && (
          <button
            type="button"
            className="flex items-center gap-3 rounded-xl border border-accent/50 bg-accent/8 p-3 text-left transition-colors hover:border-accent hover:bg-accent/14 dark:bg-accent/12 dark:hover:bg-accent/20"
            onClick={onDescribe}
          >
            <IconMessageCircle className="size-5 shrink-0 text-accent" />
            <div className="min-w-0">
              <div className="text-sm font-medium">
                {i18n.t("options.selectionToolbar.customActions.form.chat.describe")}
              </div>
              <div className="text-xs text-muted-foreground">
                {i18n.t("options.selectionToolbar.customActions.form.chat.describeDescription")}
              </div>
            </div>
          </button>
        )}
        {CUSTOM_ACTION_TEMPLATES.map((template) => (
          <button
            key={template.id}
            type="button"
            className="flex items-center gap-3 rounded-xl border p-3 text-left transition-colors hover:bg-muted/70"
            onClick={() => onSelect(template)}
          >
            <Icon
              icon={template.icon}
              className="size-5 shrink-0 text-zinc-600 dark:text-zinc-300"
            />
            <div className="min-w-0">
              <div className="text-sm font-medium">{tTemplateKey(template.nameKey)}</div>
              <div className="text-xs text-muted-foreground">
                {tTemplateKey(template.descriptionKey)}
              </div>
            </div>
          </button>
        ))}
      </div>
    </DialogContent>
  )
}
