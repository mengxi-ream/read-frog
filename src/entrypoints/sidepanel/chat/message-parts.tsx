import type { ReactNode } from "react"
import type { StepRow, ToolStepRow } from "./answer-steps"
import type { ToolCallPart } from "./call-title"
import type {
  ChatActionSubject,
  ChatCompactionData,
  ChatHighlightsContext,
  ChatPageContext,
  ChatSelectionContext,
  ChatWebSource,
} from "@/utils/chat/types"
import {
  IconAlertTriangle,
  IconBadgeCc,
  IconBan,
  IconBook2,
  IconBrain,
  IconChevronDown,
  IconFileText,
  IconListCheck,
  IconLock,
  IconPlayerStop,
  IconQuote,
  IconSearch,
  IconWand,
  IconWorldSearch,
  IconWorldWww,
} from "@tabler/icons-react"
import { getToolName } from "ai"
import { useState } from "react"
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
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/base-ui/trace"
import { parseVideoTime } from "@/utils/chat/read-transcript"
import { notebookToolTitle } from "@/utils/chat/tool-titles"
import { isBuiltInActionId } from "@/utils/constants/custom-action"
import { i18n } from "@/utils/i18n"
import { ANNOTATION_ICON } from "@/utils/iconify/bundled-icons"
import { createLogger } from "@/utils/logging/logger"
import { sendMessage } from "@/utils/message"
import { cn } from "@/utils/styles/utils"
import { formatTimestamp } from "@/utils/subtitles/transcript"
import { usePanelHost } from "../host/context"
import { isRecordDrawn, rowsIn, sourcesOf, stepCount, toolOutput } from "./answer-steps"
import { callTitle } from "./call-title"
import { highlightsLabel } from "./highlights-label"

const log = createLogger("sidepanel/chat/message-parts")

// A step is a 12px line: an 18px line height, its icon 14px in a 16px slot.
// A line that opens is pulled out 3px above and below, so it is 24px to press.
const LINE_CLASS_NAME = "leading-normal"
const ICON_CLASS_NAME = "[&_svg:not([class*='size-'])]:size-3.5"
const TRIGGER_CLASS_NAME = "-my-[3px] py-[3px]"

/** What a line opens to: 12px, scrolled past about twelve lines. */
const DETAIL_CLASS_NAME =
  "mt-1.5 mb-0.5 max-h-60 scroll-py-1 overflow-y-auto text-sm leading-normal break-words whitespace-pre-wrap"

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

/** The name a call gives an AI action. It may give an id, which says nothing to the user. */
function namedAction(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null
  const name = value.trim()
  return isBuiltInActionId(name) || /^[\da-f]{8}-[\da-f-]{27}$/i.test(name) ? null : name
}

function readActionsTitle(input: unknown, running: boolean): string {
  const name = namedAction((input as { action?: unknown } | undefined)?.action)
  if (name === null) {
    return i18n.t(
      running ? "sidePanel.chat.tools.readingActions" : "sidePanel.chat.tools.readActions",
    )
  }
  return i18n.t(
    running ? "sidePanel.chat.tools.readingAction" : "sidePanel.chat.tools.readAction",
    [name],
  )
}

function draftActionTitle(part: ToolCallPart, running: boolean): string {
  const { name, action } = (part.input ?? {}) as { name?: unknown; action?: unknown }
  const named = toolOutput(part)?.version?.action.name ?? namedAction(name) ?? namedAction(action)
  if (named === null) {
    return i18n.t(
      running ? "sidePanel.chat.tools.tryingNewVersion" : "sidePanel.chat.tools.triedNewVersion",
    )
  }
  return i18n.t(
    running ? "sidePanel.chat.tools.tryingVersion" : "sidePanel.chat.tools.triedVersion",
    [named],
  )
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
  read_actions: {
    title: (part, running) => readActionsTitle(part.input, running),
    icon: () => <IconWand />,
  },
  draft_action: {
    title: draftActionTitle,
    icon: () => <IconWand />,
  },
}

/** Every other tool is one of the notebook's, which the server lists. */
const NOTEBOOK_TOOL_VIEW: ToolView = {
  title: (part) => notebookToolTitle(getToolName(part), part.title),
  icon: () => <IconBook2 />,
}

function viewOf(part: ToolCallPart): ToolView {
  const name = getToolName(part)
  return Object.hasOwn(TOOL_VIEWS, name) ? TOOL_VIEWS[name]! : NOTEBOOK_TOOL_VIEW
}

function rowTitle(row: StepRow): string {
  if (row.kind === "reasoning") {
    return row.state === "running" ? i18n.t("thinking.label") : i18n.t("thinking.complete")
  }
  const first = row.calls[0]!
  // A call the user did not allow is named as its card named it.
  if (row.state === "denied") {
    return i18n.t("sidePanel.chat.approval.declined", [callTitle(first)])
  }
  return viewOf(first).title(first, row.state === "running")
}

function stepsLabel(n: number): string {
  return i18n.t(n === 1 ? "sidePanel.chat.steps.countOne" : "sidePanel.chat.steps.countOther", [n])
}

function sourcesLabel(n: number): string {
  return i18n.t(n === 1 ? "sidePanel.chat.steps.sourcesOne" : "sidePanel.chat.steps.sourcesOther", [
    n,
  ])
}

/** The short note after a step's title. */
function rowNote(row: StepRow): string | null {
  if (row.kind !== "tool") return null
  if (row.calls.length > 1) {
    const parts = row.calls.map((call) => ((call.input ?? {}) as { part?: number }).part ?? 1)
    return i18n.t("sidePanel.chat.steps.parts", [parts[0]!, parts.at(-1)!])
  }
  if (row.state === "empty") return i18n.t("sidePanel.chat.steps.empty")
  const sources = row.output?.sources?.length ?? 0
  return sources > 0 ? sourcesLabel(sources) : null
}

/** The icon says how a step went. Only a failure is red, and only its icon. */
function RowIcon({ row }: { row: StepRow }) {
  if (row.kind === "reasoning") return <IconBrain />
  switch (row.state) {
    case "failed":
      return <IconAlertTriangle className="text-destructive" />
    case "blocked":
      return <IconLock />
    case "denied":
      return <IconBan />
    default:
      return viewOf(row.calls[0]!).icon(row.calls[0]!)
  }
}

/** One step as one line: its icon, what it did, and a short note after it. */
function StepLine({ row }: { row: StepRow }) {
  const note = rowNote(row)
  return (
    <TraceLine status={row.state === "running" ? "running" : undefined} className={LINE_CLASS_NAME}>
      <TraceIcon className={ICON_CLASS_NAME}>
        <RowIcon row={row} />
      </TraceIcon>
      <TraceTitle>{rowTitle(row)}</TraceTitle>
      {note && <TraceDescription className="text-muted-foreground">· {note}</TraceDescription>}
    </TraceLine>
  )
}

/**
 * The pages a search found, as links. The box they are in scrolls, and so cuts
 * off what is drawn past its edge: 4px above and below the list, and a focused
 * link scrolled 4px clear of the box's edge, leave room for its focus outline.
 */
function SourceList({ sources }: { sources: ChatWebSource[] }) {
  return (
    <ol className="flex flex-col gap-2 py-1 whitespace-normal">
      {sources.map((source) => (
        <li key={source.url} className="min-w-0">
          <a
            href={source.url}
            target="_blank"
            rel="noreferrer noopener"
            title={source.url}
            className="flex min-w-0 flex-col text-muted-foreground hover:text-foreground"
          >
            <span dir="auto" className="max-w-full self-start truncate text-foreground">
              {source.title || source.url}
            </span>
            <span className="truncate">{siteOf(source.url) ?? source.url}</span>
          </a>
        </li>
      ))}
    </ol>
  )
}

/** What a step's line opens to: what the model thought, what the tool read, or the pages it found. */
function rowDetail(row: StepRow): ReactNode {
  if (row.kind === "reasoning") return row.part.text.trim() || null
  if (row.output?.sources?.length) return <SourceList sources={row.output.sources} />
  // Calls read on one after another are one line, and their text is the model's.
  if (row.calls.length > 1) return null
  return row.output?.text || null
}

/**
 * Asks the browser to let Read Frog read a site that the user has not allowed
 * it on, so that `read_url` can. Asked in the click itself: the browser grants a
 * site only from what the user just did. The tool's answer told the model to
 * have the user ask again once it is allowed. The panel in a page can't ask in
 * Firefox or Safari: it says where the user can allow the site instead.
 */
function SiteAccessButton({ pattern }: { pattern: string }) {
  const { requestSiteAccess } = usePanelHost()
  const [allowed, setAllowed] = useState(false)
  const site = siteOf(pattern.replace(/\*$/, "")) ?? pattern
  if (!requestSiteAccess) {
    return (
      <p className="text-sm leading-normal text-muted-foreground">
        {i18n.t("sidePanel.chat.tools.allowSiteInBrowser", [site])}
      </p>
    )
  }
  if (allowed) {
    return (
      <p className="text-sm leading-normal text-muted-foreground">
        {i18n.t("sidePanel.chat.tools.siteAllowed")}
      </p>
    )
  }
  return (
    <Button
      size="sm"
      variant="outline"
      className="w-fit"
      onClick={() => {
        requestSiteAccess([pattern]).then(setAllowed, (error: unknown) => {
          log.warn("Could not ask for access to a site", { error })
        })
      }}
    >
      {i18n.t("sidePanel.chat.tools.allowSite", [site])}
    </Button>
  )
}

/** What the user can do so that a step works next time, under its line, on the title's edge. */
function BlockedAction({ row }: { row: ToolStepRow }) {
  const { action, siteAccess } = row.output ?? {}
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-6">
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

/** One step: its line, which opens to what it read when there is something to show. */
function StepItem({ row }: { row: StepRow }) {
  const detail = rowDetail(row)
  const line = <StepLine row={row} />
  return (
    <Trace className="gap-0">
      {detail ? (
        <TraceCollapsible>
          <TraceCollapsibleTrigger className={TRIGGER_CLASS_NAME}>{line}</TraceCollapsibleTrigger>
          <TraceCollapsibleContent dir="auto" className={DETAIL_CLASS_NAME}>
            {detail}
          </TraceCollapsibleContent>
        </TraceCollapsible>
      ) : (
        line
      )}
      {row.kind === "tool" && row.state === "blocked" && <BlockedAction row={row} />}
    </Trace>
  )
}

function groupSummary(rows: readonly StepRow[]): string {
  const sources = sourcesOf(rows).length
  const failed = rowsIn(rows, "failed").length
  const blocked = rowsIn(rows, "blocked").length
  return [
    stepsLabel(stepCount(rows)),
    sources > 0 && sourcesLabel(sources),
    failed > 0 &&
      i18n.t(failed === 1 ? "sidePanel.chat.steps.failedOne" : "sidePanel.chat.steps.failedOther", [
        failed,
      ]),
    blocked > 0 &&
      i18n.t(
        blocked === 1 ? "sidePanel.chat.steps.needYouOne" : "sidePanel.chat.steps.needYouOther",
        [blocked],
      ),
  ]
    .filter(Boolean)
    .join(" · ")
}

/**
 * The steps between two stretches of an answer, as one line that opens to
 * them all. While the answer works on them, the line is the step it is on;
 * after, it counts them ("14 steps · 4 sources"). A step the user can do
 * something about is shown again under the line with its button, so the
 * fold never hides a button.
 */
export function StepGroup({ rows, live }: { rows: readonly StepRow[]; live: boolean }) {
  const current = rows.at(-1)
  if (!current) return null
  const failed = rowsIn(rows, "failed").length > 0
  const header = live ? (
    <TraceLine status="running" className={LINE_CLASS_NAME}>
      <TraceIcon className={ICON_CLASS_NAME}>
        <RowIcon row={current} />
      </TraceIcon>
      <TraceTitle>{rowTitle(current)}</TraceTitle>
      <TraceDescription className="text-muted-foreground">
        · {stepsLabel(stepCount(rows))}
      </TraceDescription>
    </TraceLine>
  ) : (
    <TraceLine className={LINE_CLASS_NAME}>
      <TraceIcon className={ICON_CLASS_NAME}>
        {failed ? <IconAlertTriangle className="text-destructive" /> : <IconListCheck />}
      </TraceIcon>
      <TraceTitle>{groupSummary(rows)}</TraceTitle>
    </TraceLine>
  )
  return (
    <>
      <Trace className="gap-0">
        <TraceCollapsible>
          <TraceCollapsibleTrigger className={TRIGGER_CLASS_NAME}>{header}</TraceCollapsibleTrigger>
          <TraceCollapsibleContent className="flex flex-col gap-1.5 py-0.5">
            {rows.map((row) => (
              <StepItem key={row.key} row={row} />
            ))}
          </TraceCollapsibleContent>
        </TraceCollapsible>
      </Trace>
      {rowsIn(rows, "blocked").map((row) => (
        <StepItem key={row.key} row={row} />
      ))}
    </>
  )
}

/** Before the answer's first word. */
export function ThinkingLine() {
  return (
    <Trace>
      <TraceLine status="running" className={LINE_CLASS_NAME}>
        <TraceIcon className={ICON_CLASS_NAME}>
          <IconBrain />
        </TraceIcon>
        <TraceTitle>{i18n.t("thinking.label")}</TraceTitle>
      </TraceLine>
    </Trace>
  )
}

/** Where the user stopped the answer, after the words it got to. */
export function StoppedNote() {
  return (
    <p className="flex items-center gap-2 text-sm leading-normal text-muted-foreground">
      <IconPlayerStop className="size-3.5 shrink-0" />
      {i18n.t("sidePanel.chat.stopped")}
    </p>
  )
}

/**
 * Where the model stopped being given the earlier messages as they were said.
 * Summarized or cut, it reads the same; a summary opens to what it says.
 */
export function CompactionMarker({ data }: { data: ChatCompactionData }) {
  const label = "leading-normal group-data-[variant=separator]/marker:flex-initial"
  if (data.state === "running") {
    return (
      <Marker variant="separator">
        <MarkerContent className={cn(label, "shimmer")}>
          {i18n.t("sidePanel.chat.compaction.running")}
        </MarkerContent>
      </Marker>
    )
  }
  if (!isRecordDrawn(data)) return null
  if (data.kind === "summary" && data.summary) {
    return (
      <TraceCollapsible>
        <Marker variant="separator">
          <TraceCollapsibleTrigger className={TRIGGER_CLASS_NAME}>
            <MarkerContent className={label}>
              {i18n.t("sidePanel.chat.compaction.done")}
            </MarkerContent>
          </TraceCollapsibleTrigger>
        </Marker>
        <TraceCollapsibleContent dir="auto" className={DETAIL_CLASS_NAME}>
          {data.summary}
        </TraceCollapsibleContent>
      </TraceCollapsible>
    )
  }
  return (
    // At least 16px of rule on each side, however long the words.
    <Marker variant="separator" className="before:min-w-4 after:min-w-4">
      <MarkerContent className={cn(label, "text-balance")}>
        {data.kind === "images"
          ? i18n.t("sidePanel.chat.compaction.images")
          : i18n.t("sidePanel.chat.compaction.done")}
      </MarkerContent>
    </Marker>
  )
}

/** What went with a message, as a tag: it can't be taken off, so it has no border. */
const TAG_CLASS_NAME =
  "inline-flex h-6 max-w-full min-w-0 items-center gap-1 rounded-md bg-muted/70 px-1.5 text-sm leading-normal text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-3.5 [&_svg]:shrink-0"

function PageTag({ page }: { page: ChatPageContext }) {
  return (
    <a
      href={page.url}
      target="_blank"
      rel="noreferrer noopener"
      title={page.url}
      className={TAG_CLASS_NAME}
    >
      <IconFileText />
      <span dir="auto" className="truncate">
        {page.title || page.url}
      </span>
    </a>
  )
}

/** The AI action the user opened Chat for. */
function ActionTag({ action }: { action: ChatActionSubject }) {
  return (
    <span className={cn(TAG_CLASS_NAME, "hover:text-muted-foreground")}>
      {action.kind === "new" ? <IconWand /> : <Icon icon={action.icon} className="size-3.5" />}
      <span className="truncate">
        {action.kind === "new" ? i18n.t("sidePanel.chat.actionStart.newAction") : action.name}
      </span>
    </span>
  )
}

/** The page's highlights a message was sent with: how many, and, opened, which. */
function HighlightsTag({ highlights }: { highlights: ChatHighlightsContext }) {
  const { items, omitted = 0 } = highlights
  return (
    <Collapsible className="flex max-w-full min-w-0 flex-col items-end gap-1">
      <CollapsibleTrigger className={cn(TAG_CLASS_NAME, "group/highlights cursor-pointer")}>
        <Icon icon={ANNOTATION_ICON} />
        <span className="truncate">{highlightsLabel(items.length + omitted)}</span>
        <IconChevronDown className="transition-transform group-data-panel-open/highlights:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent className="max-w-full min-w-0">
        <ul className="flex flex-col items-end gap-1 text-sm leading-normal">
          {items.map(({ text, shown, sentence }, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- a sent message's highlights never change
            <li key={index} dir="auto" className="max-w-full truncate" title={sentence || text}>
              <span className="font-medium">{text}</span>
              {shown && (
                <span className="text-muted-foreground">
                  {" · "}
                  <bdi>{shown}</bdi>
                </span>
              )}
            </li>
          ))}
          {omitted > 0 && (
            <li className="text-muted-foreground">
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

/**
 * What went with the user's message, above it on the right: the AI action it is
 * about, the page and its highlights as tags, then the selection as a quote.
 */
export function MessageContext({
  action,
  page,
  highlights,
  selection,
}: {
  action?: ChatActionSubject
  page?: ChatPageContext
  highlights?: ChatHighlightsContext
  selection?: ChatSelectionContext
}) {
  return (
    <>
      {(action || page || highlights) && (
        <div className="flex max-w-[85%] min-w-0 flex-wrap justify-end gap-1 self-end">
          {action && <ActionTag action={action} />}
          {page && <PageTag page={page} />}
          {highlights && <HighlightsTag highlights={highlights} />}
        </div>
      )}
      {selection && (
        <p className="flex max-w-[85%] min-w-0 gap-1.5 self-end rounded-md bg-muted/70 px-2 py-1 text-sm leading-normal text-muted-foreground">
          <IconQuote className="mt-0.5 size-3.5 shrink-0" />
          <span dir="auto" className="line-clamp-2 min-w-0 break-words">
            {selection.text}
          </span>
        </p>
      )}
    </>
  )
}
