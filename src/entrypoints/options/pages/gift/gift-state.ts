import type { GiftInvite, GiftStatus } from "@read-frog/api-contract"
import { atom } from "jotai"

/**
 * One cell of the stamp album. A link takes a cell from the moment it is made: its stamp is
 * stuck on while it waits, postmarked once a friend claims it, gets a lemon once the friend
 * pays, and goes grey if the friend cancels in the trial. After the links comes the cell the
 * next link goes in, then the slots still empty.
 */
export type GiftAlbumCell =
  | { kind: "invite"; invite: GiftInvite }
  | { kind: "next" }
  | { kind: "empty" }

/** The album's cells, oldest link first. `invites` comes from the server newest first. */
export function buildGiftAlbumCells(
  slots: number,
  invites: readonly GiftInvite[],
): GiftAlbumCell[] {
  const cells: GiftAlbumCell[] = [...invites]
    .reverse()
    .map((invite) => ({ kind: "invite" as const, invite }))
  for (let index = invites.length; index < slots; index++) {
    cells.push({ kind: index === invites.length ? "next" : "empty" })
  }
  return cells
}

/**
 * The slots the page counts: this plan's, or more when the window holds more links than
 * that. An Ultra member who switches to Pro at renewal keeps last year's links until the
 * new year's slots open, so the album shows up to five stamps against Pro's two.
 */
export function getGiftSlotsShown(status: { slots: number; invites: readonly GiftInvite[] }) {
  return Math.max(status.slots, status.invites.length)
}

/** Slots this year still has; a link that expired unclaimed already left `invites`. */
export function getGiftSlotsLeft(status: { slots: number; invites: readonly GiftInvite[] }) {
  return Math.max(0, status.slots - status.invites.length)
}

/**
 * The slots' year, as the album's page heading: "2026–27", or "2027" when they end within the
 * year they opened, as they do for a member who set the subscription to end soon after a
 * late-December payment.
 */
export function formatGiftYearLabel({ opensAt, closesAt }: { opensAt: Date; closesAt: Date }) {
  const opensYear = opensAt.getFullYear()
  const closesYear = closesAt.getFullYear()
  return opensYear === closesYear
    ? String(opensYear)
    : `${opensYear}–${String(closesYear).slice(2)}`
}

/**
 * Set when the gift dialog opens. It stays set for the rest of the page load, after the
 * server has recorded the dialog and stopped asking for it, so What's New knows to wait
 * for the next visit.
 */
export const giftDialogOpenedThisLoadAtom = atom(false)

/**
 * Whether What's New must not open on its own: the gift dialog opened on this load, will
 * open, or may open once the gift status arrives. A failed status request lets it go.
 */
export function giftDialogHoldsWhatsNew({
  isPending,
  status,
  openedThisLoad,
}: {
  isPending: boolean
  status: GiftStatus | undefined
  openedThisLoad: boolean
}): boolean {
  if (openedThisLoad || isPending) {
    return true
  }
  return status?.eligible === true && status.showDialog
}
