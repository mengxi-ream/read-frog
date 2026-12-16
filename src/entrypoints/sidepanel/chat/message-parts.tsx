import type { ReasoningUIPart } from "ai"
import type { ReactNode } from "react"
import type { ToolCallPart } from "./call-title"
import type {
  ChatCompactionData,
  ChatHighlightsContext,
  ChatPageContext,
  ChatSelectionContext,
  ChatToolOutput,
  ChatWebSource,
} from "@/utils/chat/types"
import type { ErrorAction } from "@/utils/error-action"
import {
  IconAlertTriangle,
  IconBadgeCc,
  IconBan,
  IconBook2,
  IconChevronDown,
  IconFileText,
  IconQuote,
  IconSearch,
  IconSparkles,
  IconWorldSearch,
  IconWorldWww,
} from "@tabler/icons-react"
import { getToolName } from "ai"
import { useState } from "react"
import { browser } from "#imports"
import { Icon } from "@/components/icon"
import { Button } from "@/components/ui/base-ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/base-ui/collapsible"
import { Marker, MarkerContent } from "@/components/ui/base-ui/marker"
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/base-ui/trace"
import { parseVideoTime } from "@/utils/chat/read-transcript"
import { notebookToolTitle } from "@/utils/chat/tool-titles"
import { i18n } from "@/utils/i18n"
import { ANNOTATION_ICON } from "@/utils/iconify/bundled-icons"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { formatTimestamp } from "@/utils/subtitles/transcript"
import { callTitle } from "./call-title"
import { highlightsLabel } from "./highlights-label"

const log = createLogger("sidepanel/chat/message-parts")

type TraceStatus = "running" | "error" | undefined

const DETAIL_CLASS_NAME =
  "max-h-48 overflow-y-auto text-sm break-words whitespace-pre-wrap text-muted-foreground"

/** What the model thought before it answered, folded away. */
export function ReasoningTrace({ part, live }: { part: ReasoningUIPart; live: boolean }) {
  const thinking = live && part.state === "streaming"
  const text = part.text.trim()
  const line = (
    <TraceLine status={thinking ? "running" : undefined}>
      <TraceIcon>
        <IconSparkles />
      </TraceIcon>
      <TraceTitle>{thinking ? i18n.t("thinking.label") : i18n.t("thinking.complete")}</TraceTitle>
    </TraceLine>
  )
  if (!text) return <Trace>{line}</Trace>
  return (
    <Trace>
      <TraceCollapsible>
        <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
        <TraceCollapsibleContent className={DETAIL_CLASS_NAME}>{text}</TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}

function readPageTitle(input: unknown, running: boolean): string {
  const { part, find } = (input ?? {}) as { part?: unknown; find?: unknown }
  if (typeof find === "string" && find.trim()) {
    return i18n.t(
      running ? "sidePanel.chat.tools.searchingPage" : "sidePanel.chat.tools.searchedPage",
      [find.trim()],
    )
  }
  if (running) return i18n.t("sidePanel.chat.tools.readingPage")
  return typeof part === "number" && part > 1
    ? i18n.t("sidePanel.chat.tools.readPagePart", [part])
    : i18n.t("sidePanel.chat.tools.readPage")
}

/** A web address's site, as a line names it: its host, without `www.`. */
function siteOf(address: unknown): string | null {
  if (typeof address !== "string") return null
  try {
    return new URL(address).hostname.replace(/^www\./, "") || null
  } catch {
    return null
  }
}

function readUrlTitle(input: unknown, running: boolean): string {
  const { url, part, find } = (input ?? {}) as { url?: unknown; part?: unknown; find?: unknown }
  // Not there yet while the call's input streams in.
  const site = siteOf(url)
  if (site === null) {
    return i18n.t(
      running ? "sidePanel.chat.tools.readingWebPage" : "sidePanel.chat.tools.readWebPage",
    )
  }
  if (typeof find === "string" && find.trim()) {
    return i18n.t(
      running ? "sidePanel.chat.tools.searchingSite" : "sidePanel.chat.tools.searchedSite",
      [site, find.trim()],
    )
  }
  if (running) return i18n.t("sidePanel.chat.tools.readingSite", [site])
  return typeof part === "number" && part > 1
    ? i18n.t("sidePanel.chat.tools.readSitePart", [site, part])
    : i18n.t("sidePanel.chat.tools.readSite", [site])
}

/** A stretch of the video a call asks for, as the tool reads it: only `to` reads from the start. */
function transcriptRange(from: unknown, to: unknown): [string, string | null] | null {
  const given = (value: unknown) => value !== undefined && value !== null && value !== ""
  if (!given(from) && !given(to)) return null
  const start = given(from) ? parseVideoTime(from) : 0
  const end = given(to) ? parseVideoTime(to) : null
  if (start === null || (given(to) && end === null)) return null
  return [formatTimestamp(start), end === null ? null : formatTimestamp(end)]
}

function webSearchTitle(input: unknown, running: boolean): string {
  const { queries } = (input ?? {}) as { queries?: unknown }
  const terms = (Array.isArray(queries) ? queries : [queries]).filter(
    (term): term is string => typeof term === "string" && term.trim() !== "",
  )
  const [first] = terms
  if (first === undefined) {
    return i18n.t(
      running ? "sidePanel.chat.tools.searchingWeb" : "sidePanel.chat.tools.searchedWeb",
    )
  }
  if (terms.length === 1) {
    return i18n.t(
      running ? "sidePanel.chat.tools.searchingWebFor" : "sidePanel.chat.tools.searchedWebFor",
      [first.trim()],
    )
  }
  return i18n.t(
    running
      ? "sidePanel.chat.tools.searchingWebForMore"
      : "sidePanel.chat.tools.searchedWebForMore",
    [first.trim(), terms.length - 1],
  )
}

function readTranscriptTitle(input: unknown, running: boolean): string {
  const { part, find, from, to } = (input ?? {}) as Record<string, unknown>
  if (typeof find === "string" && find.trim()) {
    return i18n.t(
      running
        ? "sidePanel.chat.tools.searchingTranscript"
        : "sidePanel.chat.tools.searchedTranscript",
      [find.trim()],
    )
  }
  if (running) return i18n.t("sidePanel.chat.tools.readingTranscript")
  const range = transcriptRange(from, to)
  if (range) {
    const [start, end] = range
    return end === null
      ? i18n.t("sidePanel.chat.tools.readTranscriptFrom", [start])
      : i18n.t("sidePanel.chat.tools.readTranscriptRange", [start, end])
  }
  return typeof part === "number" && part > 1
    ? i18n.t("sidePanel.chat.tools.readTranscriptPart", [part])
    : i18n.t("sidePanel.chat.tools.readTranscript")
}

function findsIn(part: ToolCallPart): boolean {
  return typeof (part.input as { find?: unknown } | undefined)?.find === "string"
}

/** How a tool's calls are shown in a line: what the call did, and the icon beside it. */
interface ToolView {
  title: (part: ToolCallPart, running: boolean) => string
  icon: (part: ToolCallPart) => ReactNode
}

/** The tools that are shown their own way, by name. */
const TOOL_VIEWS: Record<string, ToolView> = {
  read_page: {
    title: (part, running) => readPageTitle(part.input, running),
    icon: (part) => (findsIn(part) ? <IconSearch /> : <IconFileText />),
  },
  read_transcript: {
    title: (part, running) => readTranscriptTitle(part.input, running),
    icon: (part) => (findsIn(part) ? <IconSearch /> : <IconBadgeCc />),
  },
  read_url: {
    title: (part, running) => readUrlTitle(part.input, running),
    icon: (part) => (findsIn(part) ? <IconSearch /> : <IconWorldWww />),
  },
  web_search: {
    title: (part, running) => webSearchTitle(part.input, running),
    icon: () => <IconWorldSearch />,
  },
}

/** Every other tool is one of the notebook's, which the server lists. */
const NOTEBOOK_TOOL_VIEW: ToolView = {
  title: (part) => notebookToolTitle(getToolName(part), part.title),
  icon: () => <IconBook2 />,
}

function isErrorAction(value: unknown): value is ErrorAction {
  const action = value as Partial<ErrorAction> | null | undefined
  return typeof action?.label === "string" && typeof action.url === "string"
}

/** The pages a tool's answer names that a link may open: web pages only. */
function webSourcesOf(value: unknown): ChatWebSource[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (source): source is ChatWebSource =>
      typeof (source as Partial<ChatWebSource> | null)?.title === "string" &&
      typeof (source as Partial<ChatWebSource> | null)?.url === "string" &&
      /^https?:\/\//i.test((source as ChatWebSource).url),
  )
}

function toolOutput(part: ToolCallPart): ChatToolOutput | null {
  if (part.state === "output-error") return { text: part.errorText, isError: true }
  if (part.state !== "output-available") return null
  const output = part.output as Partial<ChatToolOutput> | null | undefined
  if (typeof output?.text !== "string") return null
  const sources = webSourcesOf(output.sources)
  return {
    text: output.text,
    isError: output.isError === true,
    ...(sources.length > 0 && { sources }),
    ...(isErrorAction(output.action) && { action: output.action }),
    ...(typeof output.siteAccess === "string" && { siteAccess: output.siteAccess }),
  }
}

/** The pages a search found, as links, in place of the text the model read. */
function WebSources({ sources }: { sources: ChatWebSource[] }) {
  return (
    <ol className="flex max-h-48 flex-col gap-2 overflow-y-auto text-sm">
      {sources.map((source) => (
        <li key={source.url} className="min-w-0">
          <a
            href={source.url}
            target="_blank"
            rel="noreferrer noopener"
            title={source.url}
            className="flex min-w-0 flex-col text-muted-foreground hover:text-foreground"
          >
            <span className="truncate text-foreground">{source.title || source.url}</span>
            <span className="truncate text-xs">{siteOf(source.url) ?? source.url}</span>
          </a>
        </li>
      ))}
    </ol>
  )
}

/**
 * Asks the browser to let Read Frog read a site that the user has not allowed
 * it on, so that `read_url` can. Asked in the click itself: Firefox grants a
 * site only from what the user just did. The tool's answer told the model to
 * have the user ask again once it is allowed.
 */
function SiteAccessButton({ pattern }: { pattern: string }) {
  const [allowed, setAllowed] = useState(false)
  const site = siteOf(pattern.replace(/\*$/, "")) ?? pattern
  if (allowed) {
    return (
      <p className="text-sm text-muted-foreground">{i18n.t("sidePanel.chat.tools.siteAllowed")}</p>
    )
  }
  return (
    <Button
      size="sm"
      variant="outline"
      className="w-fit"
      onClick={() => {
        browser.permissions.request({ origins: [pattern] }).then(setAllowed, (error: unknown) => {
          log.warn("Could not ask for access to a site", { error })
        })
      }}
    >
      {i18n.t("sidePanel.chat.tools.allowSite", [site])}
    </Button>
  )
}

/** What the user can do about a tool's answer: shown under its line, not folded away with it. */
function ToolOutputActions({ output }: { output: ChatToolOutput }) {
  const { action, siteAccess } = output
  if (!action && !siteAccess) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {siteAccess && <SiteAccessButton pattern={siteAccess} />}
      {action && (
        <Button
          size="sm"
          variant="outline"
          className="w-fit"
          onClick={() => void sendMessage("openPage", { url: action.url, active: true })}
        >
          {action.label}
        </Button>
      )}
    </div>
  )
}

/**
 * One tool call: what the model did, in a line, with what the tool answered
 * folded under it. `live` is whether the answer it belongs to is still being
 * written: a call without a result in an answer that is over was cut off.
 */
export function ToolTrace({ part, live }: { part: ToolCallPart; live: boolean }) {
  const output = toolOutput(part)
  const running = output === null && live
  const failed = output?.isError === true
  const status: TraceStatus = running ? "running" : failed ? "error" : undefined
  const name = getToolName(part)
  const view = Object.hasOwn(TOOL_VIEWS, name) ? TOOL_VIEWS[name]! : NOTEBOOK_TOOL_VIEW
  // A call the user did not allow is named as its card named it.
  if (part.state === "output-denied") {
    return (
      <Trace>
        <TraceLine>
          <TraceIcon>
            <IconBan />
          </TraceIcon>
          <TraceTitle>{i18n.t("sidePanel.chat.approval.declined", [callTitle(part)])}</TraceTitle>
        </TraceLine>
      </Trace>
    )
  }

  const line = (
    <TraceLine status={status}>
      <TraceIcon>{failed ? <IconAlertTriangle /> : view.icon(part)}</TraceIcon>
      <TraceTitle>{view.title(part, running)}</TraceTitle>
    </TraceLine>
  )

  if (output === null) return <Trace>{line}</Trace>
  return (
    <Trace>
      <TraceCollapsible>
        <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
        {output.sources ? (
          <TraceCollapsibleContent>
            <WebSources sources={output.sources} />
          </TraceCollapsibleContent>
        ) : (
          <TraceCollapsibleContent className={DETAIL_CLASS_NAME}>
            {output.text}
          </TraceCollapsibleContent>
        )}
      </TraceCollapsible>
      <ToolOutputActions output={output} />
    </Trace>
  )
}

/** Where the model stopped being given the earlier messages as they were said. */
export function CompactionMarker({ data }: { data: ChatCompactionData }) {
  if (data.state === "running") {
    return (
      <Marker variant="separator">
        <MarkerContent className="shimmer">
          {i18n.t("sidePanel.chat.compaction.running")}
        </MarkerContent>
      </Marker>
    )
  }
  // A record that says nothing, or that only left out what the panel never showed.
  if (data.kind === undefined || data.kind === "state") return null
  if (data.kind === "images") {
    return (
      <Marker variant="separator">
        <MarkerContent>{i18n.t("sidePanel.chat.compaction.images")}</MarkerContent>
      </Marker>
    )
  }
  if (data.kind === "trimmed" || !data.summary) {
    return (
      <Marker variant="separator">
        <MarkerContent>{i18n.t("sidePanel.chat.compaction.trimmed")}</MarkerContent>
      </Marker>
    )
  }
  return (
    <TraceCollapsible>
      <Marker variant="separator">
        <TraceCollapsibleTrigger>
          <MarkerContent>{i18n.t("sidePanel.chat.compaction.summarized")}</MarkerContent>
        </TraceCollapsibleTrigger>
      </Marker>
      <TraceCollapsibleContent className={DETAIL_CLASS_NAME}>
        {data.summary}
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
}

/** The page a message was sent from, under the message. */
export function PageChip({ page }: { page: ChatPageContext }) {
  return (
    <a
      href={page.url}
      target="_blank"
      rel="noreferrer noopener"
      title={page.url}
      className="flex max-w-full min-w-0 items-center gap-1 self-end text-sm text-muted-foreground hover:text-foreground"
    >
      <IconFileText className="size-3.5 shrink-0" />
      <span className="truncate">{page.title || page.url}</span>
    </a>
  )
}

/** The text a message was sent with, as a quote above it. */
export function SelectionQuote({ selection }: { selection: ChatSelectionContext }) {
  return (
    <div className="flex max-w-[80%] min-w-0 gap-1.5 self-end text-sm text-muted-foreground">
      <IconQuote className="mt-0.5 size-3.5 shrink-0" />
      <span className="line-clamp-3 min-w-0 break-words">{selection.text}</span>
    </div>
  )
}

/**
 * The words annotated on the page a message was sent with, as a card above it:
 * how many, and, opened, each with the meaning the page showed under it and
 * the sentence it is in.
 */
export function HighlightsCard({ highlights }: { highlights: ChatHighlightsContext }) {
  const { items, omitted = 0 } = highlights
  return (
    <Collapsible className="w-[85%] max-w-full min-w-0 self-end rounded-lg border bg-card text-sm text-card-foreground">
      <CollapsibleTrigger className="group/highlights flex w-full cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
        <Icon icon={ANNOTATION_ICON} className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-left">
          {highlightsLabel(items.length + omitted)}
        </span>
        <IconChevronDown className="size-3.5 shrink-0 transition-transform group-data-panel-open/highlights:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="flex flex-col gap-2 border-t px-2.5 py-2">
          {items.map((highlight, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- a sent message's highlights never change
            <li key={index} className="min-w-0">
              <div className="truncate">
                <span className="font-medium">{highlight.text}</span>
                {highlight.shown && (
                  <span className="text-muted-foreground"> · {highlight.shown}</span>
                )}
              </div>
              <div className="truncate text-xs text-muted-foreground" title={highlight.sentence}>
                {highlight.sentence}
              </div>
            </li>
          ))}
          {omitted > 0 && (
            <li className="text-xs text-muted-foreground">
              {i18n.t(
                omitted === 1
                  ? "sidePanel.chat.approval.moreOne"
                  : "sidePanel.chat.approval.moreOther",
                [omitted],
              )}
            </li>
          )}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}
