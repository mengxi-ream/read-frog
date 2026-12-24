import type { CSSProperties } from "react"
import type { PreviewVideo } from "./preview-video"
import { IconArrowUp, IconBadgeCc, IconEdit, IconHistory, IconPlus } from "@tabler/icons-react"
import { useAtomValue } from "jotai"
import videoStill from "@/assets/preview/video-still.webp"
import { Bubble, BubbleContent } from "@/components/ui/base-ui/bubble"
import { Button } from "@/components/ui/base-ui/button"
import { InputGroup, InputGroupAddon } from "@/components/ui/base-ui/input-group"
import { TraceDescription, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/base-ui/trace"
import { ChatModelMenu } from "@/entrypoints/sidepanel/chat/chat-model-menu"
import { SidePanelRail } from "@/entrypoints/sidepanel/components/rail"
import { getSidePanelTools } from "@/entrypoints/sidepanel/tools"
import { configAtom } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import {
  PreviewBackdrop,
  PreviewBrowserWindow,
  PreviewStage,
  PreviewTextLines,
} from "../../components/feature-preview"
import { getPreviewVideo } from "./preview-video"

// One 8-second loop: the question, the transcript being read and then read, the summary point by
// point. With reduced motion the animations are dropped and each element shows its own style: the
// finished answer, as the loop holds it before fading out.
const LOOP = "8s ease-out infinite"
const LOOP_CSS = `
@keyframes rf-chat-question { 0%, 3% { opacity: 0; transform: translateY(6px) } 7%, 93% { opacity: 1; transform: none } 97%, 100% { opacity: 0 } }
@keyframes rf-chat-reading { 0%, 12% { opacity: 0 } 15%, 30% { opacity: 1 } 32%, 100% { opacity: 0 } }
@keyframes rf-chat-read { 0%, 30% { opacity: 0 } 32%, 93% { opacity: 1 } 97%, 100% { opacity: 0 } }
@keyframes rf-chat-point-0 { 0%, 34% { opacity: 0; transform: translateY(6px) } 38%, 93% { opacity: 1; transform: none } 97%, 100% { opacity: 0 } }
@keyframes rf-chat-point-1 { 0%, 40% { opacity: 0; transform: translateY(6px) } 44%, 93% { opacity: 1; transform: none } 97%, 100% { opacity: 0 } }
@keyframes rf-chat-point-2 { 0%, 46% { opacity: 0; transform: translateY(6px) } 50%, 93% { opacity: 1; transform: none } 97%, 100% { opacity: 0 } }
@media (prefers-reduced-motion: reduce) { .rf-chat-preview * { animation: none !important } .rf-chat-reading { opacity: 0 } }
`
const loop = (name: string): CSSProperties => ({ animation: `rf-chat-${name} ${LOOP} both` })

/** The side panel's text sizes (assets/styles/text-small.css): the options page's are larger. */
const PANEL_TEXT_SIZES = {
  "--text-xs": "10px",
  "--text-sm": "12px",
  "--text-base": "14px",
} as CSSProperties

/** A video playing with its subtitles in both languages, over its title. */
function VideoPage({ video }: { video: PreviewVideo }) {
  return (
    <div className="w-[332px] p-4">
      <div
        className="relative h-[178px] overflow-hidden rounded-lg bg-cover bg-center"
        style={{ backgroundImage: `url("${videoStill}")` }}
      >
        <div className="absolute inset-x-0 bottom-[22px] flex justify-center">
          <div className="flex flex-col gap-0.5 rounded bg-black/75 px-2.5 py-1 text-center text-[12px] leading-[17px] whitespace-nowrap text-white">
            <span>{video.subtitleTranslation}</span>
            <span lang={video.lang}>{video.subtitle}</span>
          </div>
        </div>
        <div className="absolute inset-x-3 bottom-2.5 h-[3px] rounded-full bg-white/30">
          <div className="h-full w-[12%] rounded-full bg-white/90" />
          <div className="absolute top-1/2 left-[12%] size-2 -translate-1/2 rounded-full bg-white" />
        </div>
      </div>
      <div
        className="mt-3 text-[15px] leading-5 font-semibold text-neutral-950 dark:text-neutral-100"
        lang={video.lang}
      >
        {video.title}
      </div>
      <PreviewTextLines widths={[52]} className="pt-3" />
    </div>
  )
}

/** The step the answer took, while it runs or once it is done. */
function TranscriptStep({ running }: { running: boolean }) {
  return (
    <TraceLine status={running ? "running" : undefined} className="leading-normal">
      <TraceIcon className="[&_svg:not([class*='size-'])]:size-3.5">
        <IconBadgeCc />
      </TraceIcon>
      <TraceTitle>
        {i18n.t(
          running
            ? "sidePanel.chat.tools.readingTranscript"
            : "sidePanel.chat.tools.readTranscript",
        )}
      </TraceTitle>
      {/* Chat folds a finished step into this count alone. The picture keeps the step's name, which
          says that Chat read the video. */}
      <TraceDescription className="text-muted-foreground">
        · {i18n.t("sidePanel.chat.steps.countOne", [1])}
      </TraceDescription>
    </TraceLine>
  )
}

function Conversation({ video }: { video: PreviewVideo }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 px-4 pt-1.5">
      <Bubble variant="muted" align="end" className="max-w-[85%]" style={loop("question")}>
        <BubbleContent className="rounded-lg px-3 py-2 text-base leading-relaxed">
          {i18n.t("sidePanel.chat.suggestions.summarizeVideo")}
        </BubbleContent>
      </Bubble>
      <div className="flex flex-col gap-3">
        <div className="relative">
          <div className="rf-chat-reading absolute inset-0" style={loop("reading")}>
            <TranscriptStep running />
          </div>
          <div style={loop("read")}>
            <TranscriptStep running={false} />
          </div>
        </div>
        <ul className="flex list-disc flex-col gap-1 pl-6 text-base leading-relaxed marker:text-muted-foreground">
          {video.points.map(({ time, text }, index) => (
            <li key={time} style={loop(`point-${index}`)}>
              <span className="font-semibold">{time}</span> {text}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

function Composer() {
  return (
    <div className="px-4 pb-4">
      <InputGroup>
        <div className="w-full px-3 pt-2 pb-2 text-base leading-relaxed text-muted-foreground">
          {i18n.t("sidePanel.chat.placeholder")}
        </div>
        <InputGroupAddon align="block-end" className="gap-1 px-3 pb-3">
          <Button size="icon-sm" variant="ghost-secondary">
            <IconPlus />
          </Button>
          <ChatModelMenu />
          <Button size="icon-sm" className="ml-auto shrink-0 rounded-full opacity-40">
            <IconArrowUp />
          </Button>
        </InputGroupAddon>
      </InputGroup>
    </div>
  )
}

/** Chat in the side panel beside a video, asked to summarize it: it reads the transcript first. */
export function ChatPreview() {
  const video = getPreviewVideo()
  const tools = getSidePanelTools(useAtomValue(configAtom))

  return (
    <PreviewBackdrop
      role="img"
      aria-label={i18n.t("options.chat.demoImageAlt")}
      className="rf-chat-preview"
    >
      <style>{LOOP_CSS}</style>
      <PreviewStage>
        <PreviewBrowserWindow className="inset-x-[28px] top-[16px]">
          <VideoPage video={video} />
          <div
            className={cn(
              "absolute inset-y-0 right-0 flex w-[426px] [zoom:0.78]",
              "border-l border-[#ececec] bg-background text-base text-foreground dark:border-neutral-800",
            )}
            style={PANEL_TEXT_SIZES}
          >
            <div className="flex min-w-0 flex-1 flex-col">
              {/* SidePanelToolHeader's look without its h1, which would be the page's second. */}
              <div className="flex h-11 shrink-0 items-center gap-0.5 pr-1.5 pl-4">
                <span className="mr-auto truncate text-base font-semibold">
                  {i18n.t("sidePanel.tools.chat")}
                </span>
                <Button variant="ghost-secondary" size="icon">
                  <IconHistory className="size-4" />
                </Button>
                <Button variant="ghost-secondary" size="icon">
                  <IconEdit className="size-4" />
                </Button>
              </div>
              <Conversation video={video} />
              <Composer />
            </div>
            <SidePanelRail tools={tools} activeToolId="chat" onToolChange={() => {}} side="right" />
          </div>
        </PreviewBrowserWindow>
      </PreviewStage>
    </PreviewBackdrop>
  )
}
