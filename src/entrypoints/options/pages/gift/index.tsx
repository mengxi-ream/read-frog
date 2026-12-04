import type { GiftInvite } from "@read-frog/api-contract"
import { IconCheck, IconCopy, IconLink } from "@tabler/icons-react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useEffect, useEffectEvent, useRef, useState } from "react"
import { Navigate } from "react-router"
import { Button } from "@/components/ui/base-ui/button"
import { env } from "@/env"
import { i18n } from "@/utils/i18n"
import { orpc } from "@/utils/orpc/client"
import { PageLayout } from "../../components/page-layout"
import { GiftAlbum, GiftStampGlyph } from "./gift-album"
import {
  buildGiftAlbumCells,
  formatGiftYearLabel,
  getGiftSlotsLeft,
  getGiftSlotsShown,
} from "./gift-state"
import { useGiftStatus } from "./use-gift-status"

type EligibleGiftStatus = Extract<
  NonNullable<ReturnType<typeof useGiftStatus>["status"]>,
  { eligible: true }
>

// Digits only, in the browser's own order, like the extension's other dates
// (see `formatSignInDate`): Chromium has no date words for some UI languages,
// Azerbaijani among them, and falls back to ICU's root locale ("M12 4").
function formatMonthDay(date: Date) {
  return new Intl.DateTimeFormat(undefined, { month: "numeric", day: "numeric" }).format(date)
}

function formatFullDate(date: Date) {
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).format(date)
}

export function buildGiftInviteUrl(code: string) {
  return `${env.WXT_WEBSITE_URL}/gift/${code}`
}

/** The link as the row shows it: no scheme and no `www.`, as people say it aloud. */
function displayInviteUrl(code: string) {
  return buildGiftInviteUrl(code)
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
}

function CopyLinkButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timerRef.current), [])

  const copy = async () => {
    await navigator.clipboard.writeText(buildGiftInviteUrl(code))
    setCopied(true)
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setCopied(false), 1200)
  }

  return (
    <Button variant="outline" size="sm" onClick={() => void copy()} data-testid="gift-copy-link">
      {copied ? <IconCheck /> : <IconCopy />}
      <span>{i18n.t(copied ? "options.gift.sent.copied" : "options.gift.sent.copy")}</span>
    </Button>
  )
}

function SentRow({ invite, fresh }: { invite: GiftInvite; fresh: boolean }) {
  let title: string
  let detail: React.ReactNode
  if (invite.state === "pending") {
    title = i18n.t("options.gift.sent.pendingTitle")
    detail = (
      <>
        <span className="font-mono text-[12.5px]">{displayInviteUrl(invite.code)}</span>
        {" · "}
        {i18n.t("options.gift.sent.pendingExpires", [formatMonthDay(invite.expiresAt)])}
      </>
    )
  } else {
    title = invite.friend ?? i18n.t("options.gift.sent.friendDeleted")
    if (invite.state === "trialing") {
      detail = invite.trialEndsAt
        ? i18n.t("options.gift.sent.trialing", [formatMonthDay(invite.trialEndsAt)])
        : i18n.t("options.gift.sent.trialingNoDate")
    } else if (invite.state === "paid") {
      detail = i18n.t("options.gift.sent.paid")
    } else {
      detail = i18n.t("options.gift.sent.canceled")
    }
  }

  return (
    <div
      className="rf-gift-row flex items-center gap-3 rounded-[10px] bg-card px-4 py-3 ring-1 ring-border"
      data-fresh={fresh ? "" : undefined}
      data-state={invite.state}
      data-testid="gift-sent-row"
    >
      <GiftStampGlyph state={invite.state} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm leading-4 font-medium">{title}</div>
        <div className="mt-1 truncate text-[13px] leading-4 text-muted-foreground">{detail}</div>
      </div>
      {invite.state === "pending" && <CopyLinkButton code={invite.code} />}
    </div>
  )
}

const HOW_STEPS = [
  { state: "pending", text: "options.gift.how.step1" },
  { state: "trialing", text: "options.gift.how.step2" },
  { state: "paid", text: "options.gift.how.step3" },
] as const

function HowFriendsClaim() {
  return (
    <section>
      <h2 className="mt-2 mb-2.5 text-sm font-medium">{i18n.t("options.gift.how.title")}</h2>
      <ol className="m-0 grid list-none gap-2 p-0">
        {HOW_STEPS.map((step, index) => (
          <li key={step.text} className="grid grid-cols-[32px_20px_minmax(0,1fr)] gap-x-3">
            <GiftStampGlyph state={step.state} />
            <span className="pt-1.5 font-mono text-xs leading-5 tracking-[0.02em] text-muted-foreground">
              {String(index + 1).padStart(2, "0")}
            </span>
            <span className="pt-1.5 text-sm leading-5 text-foreground">{i18n.t(step.text)}</span>
          </li>
        ))}
      </ol>
      <p className="mt-2 pl-[76px] text-[13px] leading-[18px] text-muted-foreground">
        {i18n.t("options.gift.how.eligibility")}
      </p>
    </section>
  )
}

function GiftPageContent({ status }: { status: EligibleGiftStatus }) {
  const queryClient = useQueryClient()
  const [freshInviteId, setFreshInviteId] = useState<string>()
  const visitedRef = useRef(false)

  const invalidateStatus = () => queryClient.invalidateQueries({ queryKey: orpc.gift.key() })

  const markVisited = useMutation(
    orpc.gift.markPageVisited.mutationOptions({
      meta: { suppressToast: true },
      onSuccess: () => invalidateStatus(),
    }),
  )
  const createInvite = useMutation(
    orpc.gift.createInvite.mutationOptions({
      meta: { errorDescription: i18n.t("options.gift.createInviteError") },
      onSuccess: async (invite) => {
        setFreshInviteId(invite.id)
        await invalidateStatus()
      },
      // Out of slots or no longer yearly: the status says which.
      onError: () => invalidateStatus(),
    }),
  )

  // Opening the page clears the sidebar dot until next year's slots open.
  const markPageVisited = useEffectEvent(() => {
    if (visitedRef.current) {
      return
    }
    visitedRef.current = true
    markVisited.mutate({})
  })
  useEffect(() => {
    if (status.showDot) {
      markPageVisited()
    }
  }, [status.showDot])

  const slotsLeft = getGiftSlotsLeft(status)
  const slotsShown = getGiftSlotsShown(status)
  const cells = buildGiftAlbumCells(status.slots, status.invites)
  const yearLabel = formatGiftYearLabel(status)
  const stampCount = i18n.t("options.gift.album.count", [slotsShown])

  const create = () => {
    if (!createInvite.isPending && slotsLeft > 0) {
      createInvite.mutate({})
    }
  }

  return (
    <PageLayout
      title={i18n.t("options.gift.title")}
      description={i18n.t("options.gift.pageDescription")}
    >
      <div className="flex min-w-0 flex-col gap-5" data-testid="gift-page">
        <GiftAlbum
          cells={cells}
          size="lg"
          headEnd={`${yearLabel} · ${stampCount}`}
          freshInviteId={freshInviteId}
          onCreateInvite={create}
          isCreating={createInvite.isPending}
        />

        <div className="-mt-1 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-sm leading-5 font-medium" data-testid="gift-slots-summary">
              {slotsLeft > 0
                ? i18n.t("options.gift.slotsLeft", [slotsLeft, slotsShown])
                : i18n.t("options.gift.slotsUsedUp", [slotsShown])}
            </div>
            {/* No count: a plan switch at renewal can change next year's, and the status
                only knows this year's. */}
            {status.nextSlotsAt && (
              <div className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">
                {i18n.t("options.gift.nextSlots", [formatFullDate(status.nextSlotsAt)])}
              </div>
            )}
          </div>
          {slotsLeft > 0 && (
            <Button
              onClick={create}
              disabled={createInvite.isPending}
              data-testid="gift-create-invite"
            >
              <IconLink />
              {i18n.t("options.gift.createInvite")}
            </Button>
          )}
        </div>

        {status.invites.length > 0 && (
          <section>
            <h2 className="mt-2 mb-2.5 text-sm font-medium">{i18n.t("options.gift.sent.title")}</h2>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
              {status.invites.map((invite) => (
                <SentRow key={invite.id} invite={invite} fresh={invite.id === freshInviteId} />
              ))}
            </div>
          </section>
        )}

        <HowFriendsClaim />
      </div>
    </PageLayout>
  )
}

/**
 * Gift friends a month of Pro. Only a yearly member can, once their payment is past the refund
 * window (`GIFT_SLOTS_WAIT_DAYS`); for anyone else the page is not there, and the address lands on
 * the settings home instead.
 */
export function GiftPage() {
  const { status, isPending, isError } = useGiftStatus()

  if (isPending) {
    return null
  }
  // A failed request says nothing about eligibility, so it must not send a member home.
  if (isError) {
    return (
      <PageLayout
        title={i18n.t("options.gift.title")}
        description={i18n.t("options.gift.pageDescription")}
      >
        <p className="text-sm text-muted-foreground" data-testid="gift-load-error">
          {i18n.t("options.gift.loadError")}
        </p>
      </PageLayout>
    )
  }
  if (status?.eligible !== true) {
    return <Navigate to="/" replace />
  }
  return <GiftPageContent status={status} />
}
