import {
  IconCheck,
  IconLayoutGrid,
  IconLayoutSidebarRight,
  IconLock,
  IconLockOpen,
  IconSettings,
  IconX,
} from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import readFrogLogo from "@/assets/icons/read-frog.png"
import { TranslateIcon } from "@/components/icons/translate-icon"
import { configAtom } from "@/utils/atoms/config"
import { getFloatingButtonTools } from "@/utils/floating-button-tools"
import { i18n } from "@/utils/i18n"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { cn } from "@/utils/styles/utils"
import {
  PreviewBackdrop,
  PreviewBrowserWindow,
  PreviewStage,
  PreviewTextLines,
} from "../../components/feature-preview"

// The classes below are the floating button's own (content-runtime/side/components/floating-button),
// less the interaction states, drawn expanded as when the pointer is on it.
const HIDDEN_BUTTON_CLASS_NAME =
  "relative rounded-full border border-border bg-white p-1.5 text-neutral-600 shadow-lg dark:bg-neutral-900 dark:text-neutral-400"
const CONTROL_CLASS_NAME =
  "absolute flex size-6 items-center justify-center text-neutral-300 dark:text-neutral-700"

/**
 * A web page with the floating button on it, on the side the settings put it. On a phone it is out,
 * as after a tap or with the lock on: Translate or the side panel, whichever the frog doesn't do, the
 * Toolkit and the frog.
 */
export function FloatingButtonPreview() {
  const config = useAtomValue(configAtom)
  const { side, locked } = config.floatingButton
  const onRight = side === "right"
  const hiddenButtonClassName = cn(HIDDEN_BUTTON_CLASS_NAME, onRight ? "mr-2" : "ml-2")
  const controlClassName = cn(CONTROL_CLASS_NAME, onRight ? "-left-6" : "-right-6")
  const LockIcon = locked ? IconLock : IconLockOpen
  const isPhone = isPhoneOrTabletBrowser()
  const shows = (id: "translate" | "sidePanel") =>
    getFloatingButtonTools(config).some((tool) => tool.id === id && tool.pinned)

  return (
    <PreviewBackdrop role="img" aria-label={i18n.t("options.floatingButton.demoImageAlt")}>
      <PreviewStage>
        <PreviewBrowserWindow className="inset-x-[90px] top-[38px]">
          <div className={cn("flex flex-col pt-[26px]", onRight ? "pr-30 pl-8" : "pr-8 pl-30")}>
            <span className="mb-[17px] h-[13px] w-[46%] rounded-[5px] bg-[#e9e9e9] dark:bg-[#333]" />
            <PreviewTextLines widths={[92, 96, 84, 62]} />
            <PreviewTextLines widths={[94, 88, 70]} className="mt-[30px]" />
          </div>
          <div
            className={cn(
              "absolute top-[22px] flex [zoom:1.2] flex-col gap-2",
              onRight ? "right-0 items-end" : "left-0 items-start",
            )}
          >
            {(!isPhone || shows("translate")) && (
              <span className={hiddenButtonClassName}>
                <TranslateIcon className="size-5" />
                <IconCheck className="absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full bg-success text-white" />
              </span>
            )}
            {isPhone && shows("sidePanel") && (
              <span className={hiddenButtonClassName}>
                <IconLayoutSidebarRight className="size-5" />
              </span>
            )}
            {isPhone && (
              <span className={hiddenButtonClassName}>
                <IconLayoutGrid className="size-5" />
              </span>
            )}
            <div className="relative">
              <div
                className={cn(
                  "relative flex h-10 w-11 items-center border border-border bg-white shadow-lg dark:bg-neutral-900",
                  onRight
                    ? "justify-start rounded-l-full border-r-0"
                    : "justify-end rounded-r-full border-l-0",
                )}
              >
                <img
                  src={readFrogLogo}
                  alt=""
                  className={cn("h-8 w-8 rounded-full", onRight ? "ml-1" : "mr-1")}
                />
              </div>
              {!isPhone && (
                <>
                  <span className={cn(controlClassName, "-top-1")}>
                    <IconX className="h-3 w-3" />
                  </span>
                  <span className={cn(controlClassName, "-bottom-1")}>
                    <LockIcon className="h-3 w-3" />
                  </span>
                </>
              )}
            </div>
            {!isPhone && (
              <span className={hiddenButtonClassName}>
                <IconSettings className="h-5 w-5" />
              </span>
            )}
          </div>
        </PreviewBrowserWindow>
      </PreviewStage>
    </PreviewBackdrop>
  )
}
