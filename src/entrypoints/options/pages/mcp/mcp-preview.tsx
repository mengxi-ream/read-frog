import type { CSSProperties, ReactNode } from "react"
import { IconArrowUp, IconCheck, IconFileText, IconPaperclip } from "@tabler/icons-react"
import readFrogLogo from "@/assets/icons/read-frog.png"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import {
  PreviewBackdrop,
  PreviewBrowserWindow,
  PreviewStage,
} from "../../components/feature-preview"
import { useNotebaseScene } from "../../components/notebase-scene"

// One 8-second loop: the article and the request, the tool call working and done, the new notes
// coming into the notebase, the reply. With reduced motion the animations are dropped and each
// element shows its own style: the finished scene, as the loop holds it before fading out.
const LOOP = "8s ease-out infinite"
const LOOP_CSS = `
@keyframes rf-mcp-in-0 { 0%, 2% { opacity: 0; transform: translateY(6px) } 7%, 92% { opacity: 1; transform: none } 97%, 100% { opacity: 0 } }
@keyframes rf-mcp-in-1 { 0%, 14% { opacity: 0; transform: translateY(6px) } 19%, 92% { opacity: 1; transform: none } 97%, 100% { opacity: 0 } }
@keyframes rf-mcp-in-2 { 0%, 34% { opacity: 0; transform: translateY(6px) } 39%, 92% { opacity: 1; transform: none } 97%, 100% { opacity: 0 } }
@keyframes rf-mcp-row-0 { 0%, 30% { opacity: 0; transform: translateX(14px) } 35%, 92% { opacity: 1; transform: none } 97%, 100% { opacity: 0 } }
@keyframes rf-mcp-row-1 { 0%, 34% { opacity: 0; transform: translateX(14px) } 39%, 92% { opacity: 1; transform: none } 97%, 100% { opacity: 0 } }
@keyframes rf-mcp-row-2 { 0%, 38% { opacity: 0; transform: translateX(14px) } 43%, 92% { opacity: 1; transform: none } 97%, 100% { opacity: 0 } }
@keyframes rf-mcp-busy { 0%, 18% { opacity: 1 } 30%, 100% { opacity: 0 } }
@keyframes rf-mcp-spin { to { transform: rotate(1turn) } }
@keyframes rf-mcp-done { 0%, 29% { opacity: 0 } 31%, 100% { opacity: 1 } }
@media (prefers-reduced-motion: reduce) { .rf-mcp-preview * { animation: none !important } .rf-mcp-busy { opacity: 0 } }
`
const loop = (name: string): CSSProperties => ({ animation: `rf-mcp-${name} ${LOOP} both` })

/** The tool call as an AI client shows it: Read Frog's name, what it did, a spinner, then done. */
function ToolCall({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-neutral-200 py-1.5 pr-3 pl-2 text-[12px] dark:border-neutral-700">
      <img src={readFrogLogo} alt="" className="size-4 rounded-[4px]" />
      <span className="font-medium text-neutral-800 dark:text-neutral-200">{name}</span>
      <span className="text-neutral-500 dark:text-neutral-400">{children}</span>
      <span className="relative ml-1 size-3.5">
        <span
          className="rf-mcp-busy absolute inset-0 rounded-full border-2 border-neutral-200 border-t-neutral-500 dark:border-neutral-700 dark:border-t-neutral-300"
          style={{ animation: `rf-mcp-busy ${LOOP} both, rf-mcp-spin 0.8s linear infinite` }}
        />
        <IconCheck
          className="absolute inset-0 size-3.5 text-[#3f9a4a]"
          style={{ animation: `rf-mcp-done ${LOOP} both` }}
        />
      </span>
    </div>
  )
}

/**
 * An AI client with Read Frog connected: a student sends an article and asks for its hard words to
 * be saved, and they come into the notebase beside it.
 */
export function McpPreview() {
  const scene = useNotebaseScene()
  const row =
    "grid grid-cols-[1fr_0.8fr] gap-3 border-t border-[#f0f0f0] px-4 py-[7px] dark:border-neutral-800"
  const saved = (["abandon"] as const).map((term) => ({ term, meaning: scene.meanings[term] }))
  const added = (["habitat", "decline", "sustainable"] as const).map((term) => ({
    term,
    meaning: scene.meanings[term],
  }))

  return (
    <PreviewBackdrop
      role="img"
      aria-label={i18n.t("options.mcp.demoImageAlt")}
      className="rf-mcp-preview"
    >
      <style>{LOOP_CSS}</style>
      <PreviewStage>
        <PreviewBrowserWindow className="top-[26px] left-[36px] w-[346px]">
          <div className="flex h-full flex-col px-5 pt-4 pb-3">
            <div className="flex min-h-0 flex-1 flex-col justify-end gap-2.5">
              <div className="flex flex-col items-end gap-1.5" style={loop("in-0")}>
                <div className="flex items-center gap-2 rounded-xl border border-neutral-200 py-1.5 pr-3 pl-2 text-[11.5px] dark:border-neutral-700">
                  <span className="flex size-6 items-center justify-center rounded-md bg-[#eef1f5] text-neutral-400 dark:bg-neutral-800 dark:text-neutral-500">
                    <IconFileText className="size-3.5" />
                  </span>
                  <span className="flex flex-col leading-[14px]">
                    <span className="font-medium">Unit 5 Reading.pdf</span>
                    <span className="text-neutral-400">{scene.articleMeta}</span>
                  </span>
                </div>
                <div className="max-w-[86%] rounded-2xl rounded-br-md bg-neutral-100 px-3 py-2 text-[12.5px] leading-[18px] dark:bg-neutral-800">
                  {scene.request}
                </div>
              </div>
              <div className="self-start" style={loop("in-1")}>
                <ToolCall name={scene.productName}>{scene.toolResult}</ToolCall>
              </div>
              <p className="text-[12.5px] leading-[18px]" style={loop("in-2")}>
                {scene.reply}
              </p>
            </div>
            <div className="mt-3 flex items-center gap-2.5 rounded-2xl border border-neutral-200 px-3 py-2 text-[12px] text-neutral-400 dark:border-neutral-700 dark:text-neutral-500">
              <IconPaperclip className="size-4" />
              <span>{scene.replyPlaceholder}</span>
              <span className="ml-auto flex size-6 items-center justify-center rounded-full bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900">
                <IconArrowUp className="size-3.5" />
              </span>
            </div>
          </div>
        </PreviewBrowserWindow>
        <PreviewBrowserWindow className="top-[52px] right-[36px] z-10 w-[300px]">
          <div className="flex h-full flex-col text-[12px]">
            <div className="flex items-center gap-2 px-4 pt-3.5 pb-2.5">
              <img src={readFrogLogo} alt="" className="size-4 rounded-[4px]" />
              <span className="truncate text-[13px] font-semibold">{scene.notebaseName}</span>
              <span className="ml-auto shrink-0 text-[11px] text-neutral-400">
                {scene.notebaseLabel}
              </span>
            </div>
            <div className={cn(row, "text-[11px] text-neutral-400")}>
              <span>{scene.wordField}</span>
              <span>{scene.meaningField}</span>
            </div>
            {saved.map((note) => (
              <div key={note.term} className={row}>
                <span className="font-medium">{note.term}</span>
                <span className="truncate text-neutral-500 dark:text-neutral-400">
                  {note.meaning}
                </span>
              </div>
            ))}
            {added.map((note, index) => (
              <div key={note.term} className={cn(row, "bg-accent/15")} style={loop(`row-${index}`)}>
                <span className="font-medium">{note.term}</span>
                <span className="truncate text-neutral-600 dark:text-neutral-300">
                  {note.meaning}
                </span>
              </div>
            ))}
          </div>
        </PreviewBrowserWindow>
      </PreviewStage>
    </PreviewBackdrop>
  )
}
