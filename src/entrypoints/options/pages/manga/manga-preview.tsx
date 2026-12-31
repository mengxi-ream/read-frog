import type { CSSProperties, ReactNode } from "react"
import type { PageLettering } from "./preview-lettering"
import { IconEye, IconLoader2, IconX } from "@tabler/icons-react"
import readFrogLogo from "@/assets/icons/read-frog.png"
import mangaPage from "@/assets/preview/manga-page.svg"
import { MangaIcon } from "@/components/icons/manga-icon"
import { mangaFontFamily } from "@/entrypoints/content-runtime/side/manga/render"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import {
  PreviewBackdrop,
  PreviewBrowserWindow,
  PreviewPointer,
  PreviewStage,
} from "../../components/feature-preview"
import { getPreviewLettering } from "./preview-lettering"

// One 8-second loop: a click on the button, the page being translated, the page in the reader's
// language. With reduced motion the animations are dropped and each part shows its own style: the
// translated page, as the loop holds it before it starts again.
const LOOP_CSS = `
@keyframes rf-manga-before { 0%, 43% { opacity: 1 } 46%, 94% { opacity: 0 } 97%, 100% { opacity: 1 } }
@keyframes rf-manga-after { 0%, 43% { opacity: 0 } 46%, 94% { opacity: 1 } 97%, 100% { opacity: 0 } }
@keyframes rf-manga-off { 0%, 15% { opacity: 1 } 17%, 94% { opacity: 0 } 97%, 100% { opacity: 1 } }
@keyframes rf-manga-on { 0%, 15% { opacity: 0 } 17%, 94% { opacity: 1 } 97%, 100% { opacity: 0 } }
@keyframes rf-manga-working { 0%, 18% { opacity: 0 } 20%, 43% { opacity: 1 } 45%, 100% { opacity: 0 } }
@keyframes rf-manga-done { 0%, 44% { opacity: 0 } 46%, 94% { opacity: 1 } 97%, 100% { opacity: 0 } }
@keyframes rf-manga-pointer {
  0% { transform: translate(-150px, 128px); opacity: 0 }
  3% { transform: translate(-150px, 128px); opacity: 1; animation-timing-function: cubic-bezier(.45, 0, .2, 1) }
  13% { transform: none; opacity: 1 }
  15% { transform: scale(.84); opacity: 1 }
  17%, 23% { transform: none; opacity: 1; animation-timing-function: cubic-bezier(.45, 0, .2, 1) }
  32%, 94% { transform: translate(-34px, 142px); opacity: 1 }
  97%, 100% { transform: translate(-34px, 142px); opacity: 0 }
}
@media (prefers-reduced-motion: reduce) { .rf-manga-preview * { animation: none !important } }
`
const loop = (name: string): CSSProperties => ({
  animation: `rf-manga-${name} 8s linear infinite both`,
})

/** The drawing (src/assets/preview/manga-page.svg): its width, and the middle of each bubble. */
const PAGE_WIDTH = 1000
const BUBBLES = [
  [440, 196],
  [112, 640],
] as const

/** How large the page is in the picture. */
const PAGE_SCALE = 0.392

function BubbleTexts({ lettering, style }: { lettering: PageLettering; style: CSSProperties }) {
  return (
    <div
      lang={lettering.lang}
      className={cn(
        "absolute inset-0 text-black",
        lettering.columns ? "font-semibold" : "font-bold",
      )}
      style={{ fontFamily: mangaFontFamily(lettering.lang), ...style }}
    >
      {lettering.bubbles.map(({ text, size }, index) => (
        <span
          key={text}
          className={cn(
            "absolute -translate-1/2 text-center leading-[1.16] whitespace-pre",
            lettering.columns && "[writing-mode:vertical-rl]",
          )}
          style={{
            left: BUBBLES[index]![0] * PAGE_SCALE,
            top: BUBBLES[index]![1] * PAGE_SCALE,
            fontSize: size * PAGE_SCALE,
          }}
        >
          {text}
        </span>
      ))}
    </div>
  )
}

// The page bar's and the button's own classes (content-runtime/side/manga/ui), less the
// interaction states.
const BAR_CELL_CLASS_NAME = "flex h-7 shrink-0 items-center justify-center gap-1.5 px-2 text-[13px]"
const BUTTON_CLASS_NAME = "absolute inset-0 flex items-center justify-center rounded-full"

function PageBar({
  children,
  className,
  style,
}: {
  children: ReactNode
  className?: string
  style: CSSProperties
}) {
  return (
    <div
      className={cn(
        "absolute top-[12px] right-[112px] flex items-center overflow-hidden rounded-lg border border-border/50 bg-popover text-popover-foreground shadow-md",
        className,
      )}
      style={style}
    >
      {children}
      <span className="w-px self-stretch bg-border" />
      <span className={BAR_CELL_CLASS_NAME}>
        <IconX className="size-4" />
      </span>
    </div>
  )
}

/** The frog's tab, with manga translation's button in it. */
function MangaTab() {
  return (
    <div className="absolute top-[52px] right-0 flex w-11 [zoom:1.15] flex-col rounded-l-[20px] border border-r-0 border-border bg-white shadow-lg dark:bg-neutral-900">
      <span className="flex h-10 items-center pl-1">
        <span className="relative size-8">
          <span
            className={cn(BUTTON_CLASS_NAME, "text-accent-stroke opacity-0")}
            style={loop("off")}
          >
            <MangaIcon className="size-5" />
          </span>
          <span
            className={cn(BUTTON_CLASS_NAME, "bg-accent text-accent-foreground")}
            style={loop("on")}
          >
            <MangaIcon className="size-5" />
          </span>
        </span>
      </span>
      <span className="flex h-[38px] items-center">
        <img src={readFrogLogo} alt="" className="ml-1 size-8 rounded-full" />
      </span>
    </div>
  )
}

/** A manga page in a browser: a click on Read Frog's button, and its bubbles are translated. */
export function MangaPreview() {
  const { original, translation } = getPreviewLettering()

  return (
    <PreviewBackdrop
      role="img"
      aria-label={i18n.t("options.manga.demoImageAlt")}
      className="rf-manga-preview"
    >
      <style>{LOOP_CSS}</style>
      <PreviewStage>
        <PreviewBrowserWindow className="inset-x-[72px] top-[24px]">
          <div className="absolute inset-0 overflow-hidden bg-neutral-100 dark:bg-[#161616]">
            <div
              className="absolute top-[-6px] left-[82px] dark:brightness-90"
              style={{ width: PAGE_WIDTH * PAGE_SCALE }}
            >
              <img src={mangaPage} alt="" className="block w-full" />
              <BubbleTexts lettering={original} style={{ opacity: 0, ...loop("before") }} />
              <BubbleTexts lettering={translation} style={loop("after")} />
            </div>
            <PageBar className="opacity-0" style={loop("working")}>
              <span className={cn(BAR_CELL_CLASS_NAME, "pr-2.5")}>
                <IconLoader2 className="size-4 animate-spin" />
                {i18n.t("manga.bar.working")}
              </span>
            </PageBar>
            <PageBar style={loop("done")}>
              <span className={BAR_CELL_CLASS_NAME}>
                <IconEye className="size-4.5" />
              </span>
            </PageBar>
          </div>
          <MangaTab />
          <span
            className="absolute top-[84px] right-[10px] size-[22px]"
            style={{ ...loop("pointer"), transform: "translate(-34px, 142px)" }}
          >
            <PreviewPointer className="size-[22px]" />
          </span>
        </PreviewBrowserWindow>
      </PreviewStage>
    </PreviewBackdrop>
  )
}
