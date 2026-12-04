import type { GiftInvite } from "@read-frog/api-contract"
import type { CSSProperties, ReactNode } from "react"
import type { GiftAlbumCell } from "./gift-state"
import { IconPlus } from "@tabler/icons-react"
import readFrogIcon from "@/assets/icons/read-frog.png"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import "./gift-album.css"

type GiftStampState = GiftInvite["state"]

/** Each stamp sits a little crooked, the way stamps get stuck on by hand. */
const STAMP_ROTATIONS = [-3, 2.5, -1.5, 3, -2.5, 1.5]

function Lemon() {
  return (
    <svg viewBox="0 0 30 40" aria-hidden="true">
      <circle className="rf-gift-lemon-body" cx="15" cy="3" r="2" />
      <circle className="rf-gift-lemon-body" cx="15" cy="37" r="2" />
      <path
        className="rf-gift-lemon-body"
        d="M15 4C23 4 27 12 27 20C27 28 23 36 15 36C7 36 3 28 3 20C3 12 7 4 15 4Z"
      />
      <ellipse cx="10" cy="14.5" rx="2.2" ry="5.2" fill="#fff" opacity=".55" />
    </svg>
  )
}

function StampFace({ children }: { children?: ReactNode }) {
  return (
    <span className="rf-gift-stamp">
      <span className="rf-gift-stamp-face">
        <img src={readFrogIcon} alt="" draggable={false} />
        {children}
      </span>
    </span>
  )
}

/**
 * The postmark's date: the day the friend claimed the link, as "11.01" or "01.11". Only the
 * order comes from the browser's locale, like the page's other dates; the form stays two
 * digits each, so it fits the ring ("11. 1." in Korean would not).
 */
export function formatPostmarkDate(date: Date, locale?: string): string {
  const parts = new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric" })
    .formatToParts(date)
    .map((part) => part.type)
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return parts.indexOf("day") < parts.indexOf("month") ? `${day}.${month}` : `${month}.${day}`
}

/** A round date cancel in the stamp's top-right corner; the viewBox is the 4:5 stamp. */
function Postmark({ date }: { date: Date }) {
  return (
    <svg className="rf-gift-postmark" viewBox="0 0 60 75" aria-hidden="true">
      <g transform="rotate(-10 49 14)">
        <circle cx="49" cy="14" r="11.5" />
        <circle cx="49" cy="14" r="8.8" strokeDasharray="1.3 1.9" />
        {/* A fixed width keeps every "11.01" inside the dashed inner ring (r 8.2 inside its
            stroke), whatever the monospace font the platform picks. */}
        <text
          x="49"
          y="15.9"
          textAnchor="middle"
          textLength="14"
          lengthAdjust="spacingAndGlyphs"
          data-testid="gift-postmark-date"
        >
          {formatPostmarkDate(date)}
        </text>
      </g>
    </svg>
  )
}

function Stamp({ rotation = 0 }: { rotation?: number }) {
  return (
    <span className="rf-gift-stamp-wrap" style={{ "--rot": `${rotation}deg` } as CSSProperties}>
      <StampFace>
        <span className="rf-gift-stamp-text">
          <span>{i18n.t("options.gift.album.stampValue")}</span>
          <span className="rf-gift-stamp-caption">PRO</span>
        </span>
      </StampFace>
    </span>
  )
}

function InviteStamp({ invite, rotation }: { invite: GiftInvite; rotation: number }) {
  return (
    <>
      <Stamp rotation={rotation} />
      {invite.state !== "pending" && invite.state !== "canceled" && (
        <Postmark date={invite.claimedAt} />
      )}
      {invite.state === "paid" && (
        <span className="rf-gift-lemon" data-testid="gift-lemon">
          <Lemon />
        </span>
      )}
    </>
  )
}

function cellLabel(cell: GiftAlbumCell): { text: string; strong: boolean } {
  if (cell.kind === "next") {
    return { text: i18n.t("options.gift.album.slot.next"), strong: true }
  }
  if (cell.kind === "empty") {
    return { text: i18n.t("options.gift.album.slot.empty"), strong: false }
  }
  const state = cell.invite.state
  return { text: i18n.t(`options.gift.album.slot.${state}`), strong: state === "paid" }
}

/**
 * The stamp album: a cell per slot. On the page the cell the next link goes in is a button that
 * makes one; in the dialog it only shows where the first stamp will go.
 */
export function GiftAlbum({
  cells,
  size,
  headEnd,
  freshInviteId,
  onCreateInvite,
  isCreating = false,
}: {
  cells: GiftAlbumCell[]
  size: "sm" | "lg"
  headEnd?: ReactNode
  freshInviteId?: string
  onCreateInvite?: () => void
  isCreating?: boolean
}) {
  const style = { "--n": cells.length } as CSSProperties

  return (
    <div
      className="rf-gift rf-gift-album"
      data-size={size}
      data-few={cells.length <= 2 ? "" : undefined}
      data-testid="gift-album"
      style={style}
    >
      <div className="rf-gift-album-head">
        <span>{i18n.t("options.gift.album.title")}</span>
        {headEnd && <span>{headEnd}</span>}
      </div>
      <div className="rf-gift-album-grid">
        {cells.map((cell, index) => {
          const label = size === "lg" ? cellLabel(cell) : undefined
          const state = cell.kind === "invite" ? cell.invite.state : undefined
          const key = cell.kind === "invite" ? cell.invite.id : `${cell.kind}-${index}`
          const content = (
            <>
              <span className="rf-gift-slot">
                {cell.kind === "invite" && (
                  <InviteStamp
                    invite={cell.invite}
                    rotation={STAMP_ROTATIONS[index % STAMP_ROTATIONS.length] ?? 0}
                  />
                )}
                {cell.kind === "next" && <Stamp />}
                {cell.kind === "next" && onCreateInvite && (
                  <span className="rf-gift-plus">
                    <IconPlus stroke={2.6} />
                  </span>
                )}
              </span>
              {label && (
                <span className="rf-gift-cell-label" data-strong={label.strong ? "" : undefined}>
                  {label.text}
                </span>
              )}
            </>
          )
          const cellProps = {
            className: "rf-gift-cell",
            "data-kind": cell.kind,
            "data-state": state,
            "data-fresh":
              cell.kind === "invite" && cell.invite.id === freshInviteId ? "" : undefined,
            "data-testid": "gift-album-cell",
          }

          if (cell.kind === "next" && onCreateInvite) {
            return (
              <button
                key={key}
                type="button"
                {...cellProps}
                disabled={isCreating}
                title={i18n.t("options.gift.createInvite")}
                onClick={onCreateInvite}
              >
                {content}
              </button>
            )
          }
          return (
            <div key={key} {...cellProps}>
              {content}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** The same states, small, for the lists on the page. */
export function GiftStampGlyph({
  state,
  className,
}: {
  state: GiftStampState
  className?: string
}) {
  return (
    <span className={cn("rf-gift rf-gift-glyph", className)} aria-hidden="true">
      <span className="rf-gift-mini" data-state={state}>
        <StampFace />
        {(state === "trialing" || state === "paid") && <i className="rf-gift-mini-postmark" />}
        {state === "paid" && (
          <span className="rf-gift-mini-lemon">
            <Lemon />
          </span>
        )}
      </span>
    </span>
  )
}
