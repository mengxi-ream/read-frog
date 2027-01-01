import type { ReactElement } from "react"
import type { PictureController, PictureSnapshot, PictureView } from "../controller"
import type { ImageTranslationKind } from "@/utils/image-translation/contract"
import {
  IconAlertTriangle,
  IconInfoCircle,
  IconList,
  IconLoader2,
  IconRefresh,
  IconX,
} from "@tabler/icons-react"
import { Fragment, useLayoutEffect, useRef } from "react"
import { createPortal } from "react-dom"
import { useTheme } from "@/components/providers/theme-provider"
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/base-ui/hover-card"
import { i18n } from "@/utils/i18n"
import { isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { cn } from "@/utils/styles/utils"
import { applyTheme } from "@/utils/theme"
import { shadowWrapper } from "../../main"
import { BarSurface, PeekButton, TOOLBAR_BUTTON, ToolbarDivider } from "../../manga/ui/page-bars"
import { KindExplanation, KindIcon, kindName, KindPlanMark, KINDS } from "./kind"
import { PassageList } from "./passages"

interface BarProps {
  controller: PictureController
  picture: PictureView
  snapshot: PictureSnapshot
}

/** Each picture's bar, in its overlay, over the picture's top right corner. */
export function PictureBars({ controller, snapshot }: Omit<BarProps, "picture">) {
  return snapshot.pictures.map((picture) => (
    <PictureBarPortal
      key={picture.id}
      controller={controller}
      picture={picture}
      snapshot={snapshot}
    />
  ))
}

function PictureBarPortal(props: BarProps) {
  const { controller, picture, snapshot } = props
  const { theme } = useTheme()
  const { id, slot, bar, barOut, peeking, narrow } = picture
  useLayoutEffect(() => applyTheme(slot, theme), [slot, theme])
  // How wide it is goes by all of these.
  const look = JSON.stringify([bar, narrow, snapshot.plan])
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `look` is a re-run trigger, not a value the effect reads
  useLayoutEffect(() => controller.barDrawn(id), [controller, id, look])
  const isOut = barOut || peeking
  return createPortal(
    <div
      data-testid="picture-bar"
      data-bar={bar.type}
      className={cn(
        "pointer-events-auto w-max shrink-0 transition-opacity duration-300",
        !isOut &&
          "pointer-events-none opacity-0 focus-within:pointer-events-auto focus-within:opacity-100",
      )}
      // The site keeps the focus.
      onMouseDown={(event) => event.preventDefault()}
    >
      <BarSurface>
        <BarContent {...props} />
      </BarSurface>
    </div>,
    slot,
  )
}

function BarContent(props: BarProps) {
  const { controller, picture } = props
  const { id, bar } = picture
  switch (bar.type) {
    case "offer":
      return <OfferBar {...props} />
    case "working":
      return (
        <>
          <span
            role="status"
            className={cn(TOOLBAR_BUTTON, "cursor-progress pr-2.5 hover:bg-transparent")}
          >
            <IconLoader2 className="size-4 animate-spin" />
            {i18n.t(`imageTranslation.working.${bar.kind}`)}
          </span>
          <CloseButton
            label={i18n.t("imageTranslation.cancel")}
            onClick={() => controller.cancel(id)}
          />
        </>
      )
    case "note":
      return <NoteBar {...props} bar={bar} />
    default:
      return <DoneBar {...props} kind={bar.kind} />
  }
}

function CloseButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <>
      <ToolbarDivider />
      <button type="button" aria-label={label} className={TOOLBAR_BUTTON} onClick={onClick}>
        <IconX className="size-4" />
      </button>
    </>
  )
}

/** Says what a kind does while the pointer is on its button; its name too, where that has none. */
function Explained({
  kind,
  named,
  children,
}: {
  kind: ImageTranslationKind
  named: boolean
  children: ReactElement
}) {
  return (
    <HoverCard>
      <HoverCardTrigger delay={200} closeDelay={0} render={children} />
      <HoverCardContent
        container={shadowWrapper ?? document.body}
        align="start"
        alignOffset={0}
        sideOffset={6}
        // The pointer is on its way to a button: it goes past this one.
        positionerClassName="z-2147483647 pointer-events-none"
        className="notranslate pointer-events-none w-max max-w-72 p-2.5"
      >
        <span className="flex flex-col gap-1">
          {named && <span className="text-[13px] leading-4 font-medium">{kindName(kind)}</span>}
          <KindExplanation kind={kind} />
        </span>
      </HoverCardContent>
    </HoverCard>
  )
}

function OfferBar({ controller, picture, snapshot }: BarProps) {
  const { id, narrow } = picture
  return (
    <>
      {KINDS.map((kind, index) => (
        <Fragment key={kind}>
          {index > 0 && <ToolbarDivider />}
          <Explained kind={kind} named={narrow}>
            <button
              type="button"
              aria-label={kindName(kind)}
              className={cn(TOOLBAR_BUTTON, !narrow && "px-2.5")}
              onClick={() => controller.startById(id, kind)}
            >
              <KindIcon kind={kind} className="size-4" />
              {!narrow && kindName(kind)}
              <KindPlanMark kind={kind} plan={snapshot.plan} />
            </button>
          </Explained>
        </Fragment>
      ))}
      {/* Empty for a local file: there is no site to hide them on. */}
      {window.location.hostname && (
        <CloseButton
          label={i18n.t("imageTranslation.hideButtons")}
          onClick={() => controller.hideButtons()}
        />
      )}
    </>
  )
}

function NoteBar({
  controller,
  picture,
  bar,
}: BarProps & { bar: Extract<PictureView["bar"], { type: "note" }> }) {
  const { id } = picture
  const { note, action } = bar
  return (
    <>
      <span
        role="status"
        className={cn(TOOLBAR_BUTTON, "cursor-default pr-2.5 hover:bg-transparent")}
      >
        {note === "failed" ? (
          <IconAlertTriangle className="size-4 shrink-0 text-destructive" />
        ) : (
          <IconInfoCircle className="size-4 shrink-0 text-muted-foreground" />
        )}
        {i18n.t(`imageTranslation.note.${note}`)}
      </span>
      {action && (
        <>
          <ToolbarDivider />
          <button
            type="button"
            className={cn(TOOLBAR_BUTTON, "px-2.5")}
            onClick={() =>
              action === "retry" ? controller.retry(id) : controller.startById(id, "standard")
            }
          >
            {action === "retry" ? (
              <IconRefresh className="size-4" />
            ) : (
              <KindIcon kind="standard" className="size-4" />
            )}
            {action === "retry"
              ? i18n.t("imageTranslation.retry")
              : i18n.t("imageTranslation.useStandard")}
          </button>
        </>
      )}
      <CloseButton
        label={i18n.t("imageTranslation.close")}
        onClick={() => controller.restore(id)}
      />
    </>
  )
}

function DoneBar({
  controller,
  picture,
  snapshot,
  kind,
}: BarProps & { kind: ImageTranslationKind }) {
  const { id, peeking } = picture
  const listButton = useRef<HTMLButtonElement>(null)
  const list = snapshot.list?.id === id ? snapshot.list : null
  return (
    <>
      <PeekButton peeking={peeking} onPeek={(on) => controller.peek(id, on)} />
      <ToolbarDivider />
      <span className="flex h-7 items-center px-1">
        <span className="flex items-center rounded-md bg-muted p-0.5">
          {KINDS.map((other) => (
            <button
              key={other}
              type="button"
              aria-pressed={other === kind}
              className={cn(
                "flex h-5 cursor-pointer items-center gap-1 rounded-[5px] px-1.5 text-[13px] whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground",
                other === kind && "bg-background text-foreground shadow-sm",
              )}
              onClick={() => controller.startById(id, other)}
            >
              {i18n.t(`imageTranslation.kind.${other}.short`)}
              {other !== kind && <KindPlanMark kind={other} plan={snapshot.plan} />}
            </button>
          ))}
        </span>
      </span>
      {kind === "standard" && (
        <>
          <ToolbarDivider />
          <button
            ref={listButton}
            type="button"
            aria-expanded={list !== null}
            className={cn(TOOLBAR_BUTTON, "whitespace-nowrap", list && "bg-muted")}
            onClick={() => controller.toggleList(id)}
          >
            <IconList className="size-4" />
            {i18n.t("imageTranslation.list")}
          </button>
          {!isPhoneOrTabletBrowser() && (
            <PassageList list={list} anchor={listButton} onClose={controller.closeList} />
          )}
        </>
      )}
      <CloseButton
        label={i18n.t("imageTranslation.restore")}
        onClick={() => controller.restore(id)}
      />
    </>
  )
}
