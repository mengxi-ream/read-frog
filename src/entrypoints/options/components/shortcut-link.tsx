import { IconCommand } from "@tabler/icons-react"
import { Link } from "react-router"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { hasPage } from "../app-sidebar/nav-items"
import { buildSectionLink } from "../command-palette/section-scroll"

const SHORTCUTS_PATH = "/preference/shortcuts"

/**
 * Points a setting at the row on the Shortcuts page that records its keys. Every shortcut is
 * edited in one place; the feature it belongs to only says that it has one and how to get there.
 *
 * Render inside a `ConfigItem` description, under the sentence it belongs to — the negative
 * margin pulls the ghost padding back so the label starts on the description's own edge.
 * Nothing on a phone, which has no Shortcuts page.
 */
export function ShortcutLink({ sectionId, className }: { sectionId: string; className?: string }) {
  if (!hasPage(SHORTCUTS_PATH)) return null

  return (
    <span className={cn("mt-2 flex", className)}>
      <Link
        to={buildSectionLink(SHORTCUTS_PATH, sectionId)}
        className={cn(
          buttonVariants({ variant: "ghost", size: "xs" }),
          "-ml-2.5 h-auto min-h-6 shrink whitespace-normal text-muted-foreground",
        )}
      >
        <IconCommand />
        {i18n.t("options.shortcuts.setShortcut")}
      </Link>
    </span>
  )
}
