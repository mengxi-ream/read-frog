import type { BillingPaymentDue } from "@read-frog/api-contract"
import type { ComponentProps } from "react"
import type { Plan } from "@/components/badges/plan-badge"
import type { SessionStatus } from "@/utils/auth/session-status"
import { IconLoader2, IconLogout, IconRefresh, IconWorld } from "@tabler/icons-react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { useRef, useState } from "react"
import guest from "@/assets/icons/avatars/guest.svg"
import { PlanBadge } from "@/components/badges/plan-badge"
import { Avatar, AvatarBadge, AvatarFallback, AvatarImage } from "@/components/ui/base-ui/avatar"
import { Button } from "@/components/ui/base-ui/button"
import { DropdownMenuItem } from "@/components/ui/base-ui/dropdown-menu"
import { anchoredToastManager, toastManager } from "@/components/ui/base-ui/toast"
import { env } from "@/env"
import { authClient } from "@/utils/auth/auth-client"
import {
  hasAccountHostPermission,
  requestAccountHostPermission,
} from "@/utils/auth/host-permission"
import { getSessionStatus } from "@/utils/auth/session-status"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { openInNewTab } from "@/utils/navigation"
import { orpc } from "@/utils/orpc/client"
import { sleep } from "@/utils/sleep"
import { cn } from "@/utils/styles/utils"

const HOST_PERMISSION_QUERY_KEY = ["account", "hostPermission"] as const
/** Stable, so pressing Log in twice refreshes one toast instead of stacking two. */
const GRANT_ACCESS_TOAST_ID = "read-frog-account-host-permission"
/**
 * Longer than the 3s anchored default, which measured out at 3.15s on the real
 * popup — not enough to read the line, decide, and aim at the button before it
 * leaves. Matches the subtitles wall, which lengthened its own for the same
 * reason: a toast carrying an action has to outlast one that only reports.
 */
const GRANT_ACCESS_TOAST_TIMEOUT_MS = 10_000

/** Offline, a retry fails at once: without this the button would seem to do nothing. */
const RETRY_MIN_BUSY_MS = 500

/**
 * Raised over the Log in control the user just pressed, carrying the one thing
 * they cannot work out for themselves — that they are signed in and the
 * extension simply cannot see it — plus the button that fixes it. Follows the
 * subtitles wall: a sentence, an action the user chooses to press, and never a
 * navigation of its own.
 *
 * Falls back to the docked corner without an anchor, because the anchored
 * viewport drops any toast whose anchor is missing and the refusal would
 * otherwise vanish silently.
 */
function showGrantAccessToast(anchor: HTMLElement | null, onGrant: () => void) {
  const manager = anchor ? anchoredToastManager : toastManager
  const toastId = manager.add({
    id: GRANT_ACCESS_TOAST_ID,
    type: "info",
    title: i18n.t("account.grantAccessHint"),
    timeout: GRANT_ACCESS_TOAST_TIMEOUT_MS,
    // Down, not up. The account row sits at the top edge of the popup, so the
    // default "above the anchor" has nowhere to render.
    ...(anchor && { positionerProps: { anchor, side: "bottom" as const, sideOffset: 6 } }),
    // Safari grants nothing through `permissions.request`: asked for one site it
    // answers yes without asking the user or granting it. There the user allows
    // the site in Safari itself, so the toast offers no button that does nothing.
    actionProps:
      import.meta.env.BROWSER === "safari"
        ? undefined
        : {
            children: i18n.t("account.grantAccess"),
            onClick: () => {
              manager.close(toastId)
              onGrant()
            },
          },
  })
}

export const ACCOUNT_STATE = {
  LOADING: "loading",
  GUEST: "guest",
  /** The session couldn't be read, so whether anyone is signed in isn't known. */
  CHECK_FAILED: "checkFailed",
  AUTHED: "authed",
} as const

type AccountState = (typeof ACCOUNT_STATE)[keyof typeof ACCOUNT_STATE]
type AccountMenu = ReturnType<typeof useUserAccountMenu>

function getUserInitials(name: string | null | undefined) {
  const normalizedName = name?.trim()
  if (!normalizedName) return "U"

  const parts = normalizedName.split(/\s+/)
  const initials =
    parts.length > 1
      ? `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`
      : Array.from(normalizedName).slice(0, 2).join("")

  return initials.toUpperCase()
}

export function openLogIn() {
  void openInNewTab(`${env.WXT_WEBSITE_URL}/log-in`)
}

export function openWebApp() {
  void openInNewTab(`${env.WXT_WEBSITE_URL}/home`)
}

/**
 * Whether the last session check that finished failed. better-auth drops the error when it asks
 * again, so without holding it, a retry would take its own button away while it runs.
 */
function useSessionCheckFailed(status: SessionStatus): boolean {
  const [failed, setFailed] = useState(false)
  if (status === "loading") return failed
  if (failed !== (status === "error")) setFailed(!failed)
  return status === "error"
}

function getAccountState({
  sessionStatus,
  checkFailed,
  hostAccess,
}: {
  sessionStatus: SessionStatus
  checkFailed: boolean
  /** `undefined` until the browser has said. */
  hostAccess: boolean | undefined
}): AccountState {
  if (sessionStatus === "ready") return ACCOUNT_STATE.AUTHED
  if (checkFailed) {
    if (hostAccess === undefined) return ACCOUNT_STATE.LOADING
    // Without site access a retry can't help. Log in says so and offers the grant.
    return hostAccess ? ACCOUNT_STATE.CHECK_FAILED : ACCOUNT_STATE.GUEST
  }
  return sessionStatus === "loading" ? ACCOUNT_STATE.LOADING : ACCOUNT_STATE.GUEST
}

export function useUserAccountMenu() {
  const session = authClient.useSession()
  const { data, isPending } = session
  const user = data?.user
  const plan = useAccountPlanQuery(user?.id).data?.plan
  const logout = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.signOut()
      if (error) throw error
    },
    meta: { errorDescription: i18n.t("account.logoutError") },
  })

  const hostPermission = useQuery({
    queryKey: HOST_PERMISSION_QUERY_KEY,
    queryFn: hasAccountHostPermission,
    // The browser answers this one. Without it the query waits for a connection when offline.
    networkMode: "always",
    staleTime: 30_000,
    meta: { suppressToast: true },
  })

  // Anchors the toast to the Log in control, so the explanation lands on the
  // thing that was just pressed rather than in the corner of the popup.
  const logInAnchorRef = useRef<HTMLButtonElement | null>(null)

  const grantAccess = useMutation({
    mutationFn: async () => {
      const granted = await requestAccountHostPermission()
      if (!granted) return

      // Ordered on purpose. The background caches the session verdict for 24h
      // and only evicts it on a cookie change, which granting a permission is
      // not — refetching first would just re-serve the stale "signed out".
      await sendMessage("invalidateAuthCache")
      await Promise.all([hostPermission.refetch(), session.refetch()])
    },
    meta: { errorDescription: i18n.t("account.grantAccessError") },
  })

  // One request, and only when the reader presses Retry. The request isn't waited for:
  // `isPending` covers the latest one, while a request that a newer check replaced may hang on.
  const retryCheck = useMutation({
    mutationFn: async () => {
      void session.refetch()
      await sleep(RETRY_MIN_BUSY_MS)
    },
    networkMode: "always",
  })
  const isRetryingCheck = retryCheck.isPending || isPending

  const sessionStatus = getSessionStatus({ hasUser: !!user, isPending, error: session.error })
  const checkFailed = useSessionCheckFailed(sessionStatus)

  const state = getAccountState({ sessionStatus, checkFailed, hostAccess: hostPermission.data })

  // Without the host permission the session read can never carry the cookie, so
  // "Guest" here is a withheld permission wearing a signed-out costume. Sending
  // the user to the login page would loop them straight back to this state, so
  // the press explains itself first and offers the grant instead.
  const needsHostPermission = state === ACCOUNT_STATE.GUEST && hostPermission.data === false

  const logIn = () => {
    if (!needsHostPermission) {
      openLogIn()
      return
    }
    showGrantAccessToast(logInAnchorRef.current, () => grantAccess.mutate())
  }

  return {
    state,
    user,
    plan,
    isPending,
    logout,
    grantAccess,
    needsHostPermission,
    retryCheck: () => {
      if (!isRetryingCheck) retryCheck.mutate()
    },
    isRetryingCheck,
    logIn,
    logInAnchorRef,
    displayName: user?.name?.trim() || "Guest",
    avatarSrc: user ? user.image : guest,
    fallbackText: user ? getUserInitials(user.name) : "G",
  }
}

/**
 * The billing lookup behind the account's plan. Its `data?.plan` is `undefined`
 * while the plan is unknown — signed out, still loading, or the lookup failed.
 * The account menus render nothing in that case, so a billing outage costs a
 * badge, never a broken account menu.
 *
 * Scoped by user id for the same reason `useHostedAiStatus` is: oRPC's
 * generated key ignores identity, so without the suffix a sign-out followed by
 * a different sign-in would keep showing the previous account's plan until the
 * entry went stale. Suffixing leaves `orpc.billing.key()` invalidation
 * prefix-matching intact.
 *
 * Read again whenever the page comes back into view, fresh or not: someone who
 * pays on the website returns to a page that is still open, and it would keep
 * showing Free, its upgrade badges and the features they lock, for up to the
 * five minutes of `staleTime`.
 */
function useAccountPlanQuery(userId: string | undefined) {
  return useQuery(
    orpc.billing.status.queryOptions({
      queryKey: [...orpc.billing.status.queryKey(), userId ?? "guest"],
      enabled: userId !== undefined,
      retry: false,
      staleTime: 5 * 60_000,
      refetchOnWindowFocus: "always",
      meta: { suppressToast: true },
    }),
  )
}

export type AccountAudience = Plan | "guest"

/**
 * Who is reading: `undefined` while the session or billing is still loading,
 * `null` when there is no telling — the session or billing lookup failed. Unlike
 * `useResolvedAccountPlan`, a guest and a failed lookup differ here, so a paid
 * account whose lookup failed is never taken for a guest.
 */
export function useAccountAudience(): AccountAudience | null | undefined {
  const { data, isPending, error } = authClient.useSession()
  const userId = data?.user?.id
  const planQuery = useAccountPlanQuery(userId)

  if (isPending) return undefined
  if (userId === undefined) return error ? null : "guest"
  if (planQuery.isPending) return undefined
  return planQuery.data?.plan ?? null
}

/**
 * The plan for decisions that must not act on a guess: `undefined` while the
 * session or billing is still loading, `null` once it is settled that there is
 * no plan to go on — a guest, or a failed lookup.
 */
export function useResolvedAccountPlan(): Plan | null | undefined {
  const audience = useAccountAudience()
  return audience === "guest" ? null : audience
}

/**
 * The failed renewal the signed-in account has until `dueBy` to pay: `undefined` while the
 * session or billing is still loading, `null` when there is none or no telling. A read that
 * fails drops the last answer: it may have been paid since.
 */
export function usePaymentDue(): {
  userId: string | undefined
  paymentDue: BillingPaymentDue | null | undefined
} {
  const { data: session, isPending: isSessionPending } = authClient.useSession()
  const userId = session?.user?.id
  const { data, dataUpdatedAt, isPaused, isPending, isSuccess } = useAccountPlanQuery(userId)

  const readPaymentDue = () => {
    if (userId === undefined) return isSessionPending ? undefined : null
    // Offline, the read waits for a connection: no telling.
    if (isPending) return isPaused ? null : undefined
    if (!isSuccess || !data.paymentDue) return null
    // The server keeps sending the renewal after its deadline, until a job cancels the plan.
    return data.paymentDue.dueBy.getTime() <= dataUpdatedAt ? null : data.paymentDue
  }
  return { userId, paymentDue: readPaymentDue() }
}

/**
 * The account's name with its plan beside it. `min-w-0` is what makes the
 * truncation actually happen: a flex item defaults to `min-width: auto`, which
 * refuses to shrink below its content, so without it a long name pushes the
 * badge out of the container instead of ellipsing. The badge itself never
 * shrinks — a squashed "Ultra" is worse than a shorter name.
 */
export function AccountNameWithPlan({
  account,
  className,
}: {
  account: AccountMenu
  className?: string
}) {
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5", className)}>
      <span className="truncate font-medium">{account.displayName}</span>
      {account.plan && <PlanBadge plan={account.plan} className="shrink-0" />}
    </span>
  )
}

export function AccountAvatar({
  account,
  size = "sm",
  hasError = false,
}: {
  account: AccountMenu
  size?: "default" | "sm" | "lg"
  hasError?: boolean
}) {
  return (
    <Avatar size={size} className={cn(account.isPending && "animate-pulse")}>
      <AvatarImage src={account.avatarSrc || ""} alt={account.displayName} />
      <AvatarFallback>{account.fallbackText}</AvatarFallback>
      {hasError && <AvatarBadge className="bg-destructive" />}
    </Avatar>
  )
}

export function RetryCheckIcon({
  account,
  className,
  ...props
}: { account: AccountMenu } & ComponentProps<typeof IconRefresh>) {
  return account.isRetryingCheck ? (
    <IconLoader2 aria-hidden className={cn("animate-spin", className)} {...props} />
  ) : (
    <IconRefresh aria-hidden className={className} {...props} />
  )
}

export function RetryCheckButton({
  account,
  size = "sm",
  ...props
}: { account: AccountMenu } & Omit<ComponentProps<typeof Button>, "onClick" | "disabled">) {
  return (
    <Button
      {...props}
      size={size}
      variant="outline"
      focusableWhenDisabled
      disabled={account.isRetryingCheck}
      onClick={account.retryCheck}
    >
      <RetryCheckIcon account={account} data-icon="inline-start" />
      {i18n.t("account.checkFailedRetry")}
    </Button>
  )
}

export function AccountDetails({ account }: { account: AccountMenu }) {
  return (
    <div className="flex items-center gap-2 px-1.5 py-1.5">
      <AccountAvatar account={account} />
      <div className="grid min-w-0 flex-1 text-left text-sm leading-tight">
        <AccountNameWithPlan account={account} className="text-foreground" />
        {account.user?.email && (
          <span className="truncate text-xs font-normal text-muted-foreground">
            {account.user.email}
          </span>
        )}
      </div>
    </div>
  )
}

export function WebAppMenuItem() {
  return (
    <DropdownMenuItem onClick={openWebApp} className="cursor-pointer transition-colors">
      <IconWorld aria-hidden />
      {i18n.t("account.webApp")}
    </DropdownMenuItem>
  )
}

export function LogoutMenuItem({ account }: { account: AccountMenu }) {
  const { logout } = account
  return (
    <DropdownMenuItem
      variant="destructive"
      disabled={logout.isPending}
      onClick={() => logout.mutate()}
      className="cursor-pointer transition-colors"
    >
      <IconLogout aria-hidden className={cn(logout.isPending && "animate-pulse")} />
      {i18n.t("account.logout")}
    </DropdownMenuItem>
  )
}
