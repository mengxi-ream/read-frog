import { IconSearch } from "@tabler/icons-react"
import { useSetAtom } from "jotai"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/base-ui/input-group"
import { Kbd } from "@/components/ui/base-ui/kbd"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
} from "@/components/ui/base-ui/sidebar"
import { UserAccountMenuSidebar } from "@/components/user-account-menu"
import { i18n } from "@/utils/i18n"
import { getCommandPaletteShortcutHint } from "@/utils/os"
import { commandPaletteOpenAtom } from "../command-palette/atoms"
import { CollapseToggle } from "./collapse-toggle"
import { LearnNav } from "./learn-nav"
import { ProductNav } from "./product-nav"
import { ReadAndTranslateNav } from "./read-and-translate-nav"
import { SettingsNav } from "./settings-nav"
import { ToolsNav } from "./tools-nav"
import { WhatsNewFooter } from "./whats-new-footer"

export function AppSidebar() {
  const setCommandPaletteOpen = useSetAtom(commandPaletteOpenAtom)
  const commandPaletteShortcutHint = getCommandPaletteShortcutHint()

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="transition-all group-data-[state=expanded]:px-5 group-data-[state=expanded]:pt-4">
        <UserAccountMenuSidebar />
        <InputGroup onClick={() => setCommandPaletteOpen(true)} className="bg-background">
          <InputGroupInput
            readOnly
            placeholder={i18n.t("options.commandPalette.placeholder")}
            className="cursor-pointer"
          />
          <InputGroupAddon>
            <IconSearch className="size-4 text-muted-foreground group-data-[state=collapsed]:-mx-px" />
          </InputGroupAddon>
          <InputGroupAddon align="inline-end" className="group-data-[state=collapsed]:hidden">
            <Kbd>{commandPaletteShortcutHint}</Kbd>
          </InputGroupAddon>
        </InputGroup>
      </SidebarHeader>
      <SidebarContent className="transition-all group-data-[state=expanded]:px-2">
        <ReadAndTranslateNav />
        <ToolsNav />
        <LearnNav />
        <SettingsNav />
        <ProductNav />
      </SidebarContent>
      <SidebarFooter className="transition-all group-data-[state=expanded]:px-2">
        <WhatsNewFooter />
      </SidebarFooter>
      <CollapseToggle />
    </Sidebar>
  )
}
