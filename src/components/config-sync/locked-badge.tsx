import { Badge } from "@/components/ui/base-ui/badge"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"

/**
 * "Available after update": a record a newer version made or changed on
 * another device, while sync is on. It cannot be edited here until an update,
 * and the action panel does not run an action of it (see `locked.ts`).
 */
export function ConfigSyncLockedBadge({ className }: { className?: string }) {
  return (
    <Badge
      variant="secondary"
      size="sm"
      className={cn("absolute -top-2 right-2", className)}
      title={i18n.t("configSync.lockedDescription")}
    >
      {i18n.t("configSync.locked")}
    </Badge>
  )
}
