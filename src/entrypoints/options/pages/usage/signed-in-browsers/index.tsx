import type { SignedInBrowser } from "@/utils/auth/signed-in-browsers"
import { MAX_SIGNED_IN_SESSIONS } from "@read-frog/definitions"
import { IconDeviceDesktop, IconDeviceMobile, IconDevices } from "@tabler/icons-react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { Badge } from "@/components/ui/base-ui/badge"
import { Button } from "@/components/ui/base-ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/base-ui/dialog"
import { Skeleton } from "@/components/ui/base-ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { authClient } from "@/utils/auth/auth-client"
import {
  listSignedInBrowsers,
  signOutOtherBrowsers,
  signOutSignedInBrowser,
} from "@/utils/auth/signed-in-browsers"
import { getUiLocale, i18n } from "@/utils/i18n"
import { daysSinceLastActive, sortSessions, summarizeUserAgent } from "./browser-sessions"

const SIGNED_IN_BROWSERS_QUERY_KEY = ["auth", "signedInBrowsers"] as const

/**
 * The header's count of browsers the account is signed in on, out of the
 * server's limit, which opens the list of them: the reader's own first, each
 * other one with a button to sign it out, and one to sign out all the others.
 * The same list as the website's Settings › Profile, where the extension and
 * the website in one browser count once, as they share one session.
 */
export function SignedInBrowsersButton() {
  const { data: session } = authClient.useSession()
  const userId = session?.user.id
  const currentId = session?.session.id ?? ""
  const [open, setOpen] = useState(false)
  // "Today" as of when the list was opened; it is read for a moment, not watched.
  const [now, setNow] = useState(() => new Date())

  const queryClient = useQueryClient()
  // Scoped by user id, so a sign-in as someone else never shows the last
  // account's browsers while the new list loads.
  const queryKey = [...SIGNED_IN_BROWSERS_QUERY_KEY, userId ?? "guest"]
  const sessionsQuery = useQuery({
    queryKey,
    queryFn: listSignedInBrowsers,
    enabled: userId !== undefined,
    retry: false,
    // The dialog says so in place of the list.
    meta: { suppressToast: true },
  })
  const refresh = () => queryClient.invalidateQueries({ queryKey })
  const signOut = useMutation({
    mutationFn: signOutSignedInBrowser,
    onSettled: refresh,
    meta: { errorDescription: i18n.t("account.logoutError") },
  })
  const signOutOthers = useMutation({
    mutationFn: signOutOtherBrowsers,
    onSettled: refresh,
    meta: { errorDescription: i18n.t("account.logoutError") },
  })

  const sessions = sessionsQuery.data ? sortSessions(sessionsQuery.data, currentId) : undefined
  const hasOthers = sessions?.some((listed) => listed.id !== currentId) ?? false
  const count = sessions ? `${sessions.length}/${MAX_SIGNED_IN_SESSIONS}` : undefined
  const title = i18n.t("options.usage.signedInBrowsers.title")
  // The count is the button's only visible text, so its name carries it too:
  // a screen reader hears it, and voice control can say what is shown.
  const buttonLabel = count ? `${title} ${count}` : title

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        if (!nextOpen) return
        setNow(new Date())
        // Other browsers sign in and out on their own, so read the list again
        // each time it is opened.
        if (userId !== undefined) void sessionsQuery.refetch()
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <DialogTrigger
              render={
                <Button
                  variant="outline"
                  size="sm"
                  className="tabular-nums"
                  aria-label={buttonLabel}
                />
              }
            />
          }
        >
          <IconDevices aria-hidden />
          {count}
        </TooltipTrigger>
        <TooltipContent>{title}</TooltipContent>
      </Tooltip>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-baseline gap-2">
            {title}
            {count && (
              <span className="text-sm font-normal text-muted-foreground tabular-nums">
                {count}
              </span>
            )}
          </DialogTitle>
          <DialogDescription className="text-pretty">
            {i18n.t("options.usage.signedInBrowsers.description", [MAX_SIGNED_IN_SESSIONS])}
          </DialogDescription>
        </DialogHeader>
        {/* A list already loaded stays when a later refetch fails: the query keeps its data. */}
        {!sessions && sessionsQuery.isError ? (
          <p className="text-sm text-muted-foreground">
            {i18n.t("options.usage.signedInBrowsers.loadError")}
          </p>
        ) : (
          <ul className="flex flex-col gap-3.5" aria-busy={sessions ? undefined : true}>
            {sessions
              ? sessions.map((listed) => (
                  <SessionRow
                    key={listed.id}
                    session={listed}
                    isCurrent={listed.id === currentId}
                    now={now}
                    signingOut={
                      signOutOthers.isPending ||
                      (signOut.isPending && signOut.variables === listed.id)
                    }
                    onSignOut={() => signOut.mutate(listed.id)}
                  />
                ))
              : [0, 1].map((index) => <SessionRowSkeleton key={index} />)}
          </ul>
        )}
        {hasOthers && (
          <div className="flex justify-end">
            <Button
              variant="outline"
              size="sm"
              disabled={signOutOthers.isPending}
              onClick={() => signOutOthers.mutate()}
            >
              {i18n.t("options.usage.signedInBrowsers.signOutOthers")}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function SessionRow({
  session,
  isCurrent,
  now,
  signingOut,
  onSignOut,
}: {
  session: SignedInBrowser
  isCurrent: boolean
  now: Date
  signingOut: boolean
  onSignOut: () => void
}) {
  const { label, mobile } = summarizeUserAgent(session.userAgent)
  const name = label ?? i18n.t("options.usage.signedInBrowsers.unknownBrowser")
  const DeviceIcon = mobile ? IconDeviceMobile : IconDeviceDesktop
  const locale = getUiLocale()
  const lastActive = i18n.t("options.usage.signedInBrowsers.lastActive", [
    formatDaysAgo(daysSinceLastActive(session.updatedAt, now, isCurrent), locale),
  ])
  const signedIn = i18n.t("options.usage.signedInBrowsers.signedInOn", [
    formatSignInDate(session.createdAt, now, locale),
  ])

  return (
    <li className="flex min-w-0 items-center gap-3">
      <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
        <DeviceIcon aria-hidden className="size-4" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm leading-5 font-medium text-foreground">
          <span className="min-w-0 break-words">{name}</span>
          {isCurrent && (
            <Badge variant="secondary">{i18n.t("options.usage.signedInBrowsers.current")}</Badge>
          )}
        </p>
        <p className="text-[13px] leading-[18px] text-pretty text-muted-foreground">
          {`${lastActive} · ${signedIn}`}
        </p>
      </div>
      {!isCurrent && (
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0 text-muted-foreground"
          aria-label={i18n.t("options.usage.signedInBrowsers.signOutLabel", [name])}
          disabled={signingOut}
          onClick={onSignOut}
        >
          {i18n.t("options.usage.signedInBrowsers.signOut")}
        </Button>
      )}
    </li>
  )
}

/** A `SessionRow`, line for line, so nothing moves when the list loads. */
function SessionRowSkeleton() {
  return (
    <li aria-hidden className="flex items-center gap-3">
      <Skeleton className="size-9 shrink-0 rounded-lg" />
      <div className="flex flex-1 flex-col gap-0.5">
        <div className="flex h-5 items-center">
          <Skeleton className="h-4 w-32" />
        </div>
        <div className="flex h-[18px] items-center">
          <Skeleton className="h-3 w-56 max-w-full" />
        </div>
      </div>
    </li>
  )
}

/** "today", "yesterday", "3 days ago", in the UI language. */
function formatDaysAgo(days: number, locale: string): string {
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-days, "day")
}

/** "Nov 8", or "Nov 8, 2025" for a sign-in in another year, in the browser's own zone. */
function formatSignInDate(date: Date, now: Date, locale: string): string {
  const sameYear = date.getFullYear() === now.getFullYear()
  return new Intl.DateTimeFormat(
    locale,
    sameYear
      ? { month: "short", day: "numeric" }
      : { year: "numeric", month: "short", day: "numeric" },
  ).format(date)
}
