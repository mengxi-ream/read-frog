import type { PanelShellProps } from "./panel-shell"
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer"
import { use } from "react"
import { DrawerOverlay, DrawerPortal, DrawerViewport } from "@/components/ui/base-ui/drawer"
import { i18n } from "@/utils/i18n"
import { ShadowWrapperContext } from "@/utils/react-shadow-host/create-shadow-host"
import { PanelContent } from "./panel-content"

/** The menu's box on a phone player, up from the bottom of the screen. */
export function SheetShell({ open, onClose, children, header, transition }: PanelShellProps) {
  return (
    <DrawerPrimitive.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
    >
      <DrawerPortal container={use(ShadowWrapperContext)}>
        <DrawerOverlay className="pointer-events-auto bg-black/60 supports-backdrop-filter:backdrop-blur-none" />
        <DrawerViewport>
          <DrawerPrimitive.Popup
            data-slot="subtitles-settings-panel"
            aria-label={i18n.t("options.videoSubtitles.title")}
            className="pointer-events-auto mx-2 mb-2 flex max-h-[65dvh] w-full max-w-md [transform:translateY(var(--drawer-swipe-movement-y))] touch-none flex-col rounded-xl bg-popover text-popover-foreground shadow-lg transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] outline-none data-ending-style:[transform:translateY(calc(100%+0.5rem))] data-starting-style:[transform:translateY(calc(100%+0.5rem))] data-swiping:duration-0"
          >
            <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border" />
            <DrawerPrimitive.Content className="flex min-h-0 touch-scale-125 touch-auto flex-col p-1 font-light">
              <PanelContent header={header} transition={transition}>
                {children}
              </PanelContent>
            </DrawerPrimitive.Content>
          </DrawerPrimitive.Popup>
        </DrawerViewport>
      </DrawerPortal>
    </DrawerPrimitive.Root>
  )
}
