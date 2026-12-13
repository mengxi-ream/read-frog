import { useState } from "react"
import { match } from "ts-pattern"
import { PLAN_LABEL } from "@/components/badges/plan-badge"
import { Button } from "@/components/ui/base-ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/base-ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { i18n } from "@/utils/i18n"
import {
  ACCOUNT_STATE,
  AccountAvatar,
  AccountDetails,
  LogoutMenuItem,
  WebAppMenuItem,
  useUserAccountMenu,
} from "./shared"

type AccountMenu = ReturnType<typeof useUserAccountMenu>

function PopupAccountDropdownContent({ account }: { account: AccountMenu }) {
  return (
    <DropdownMenuContent align="start" side="bottom" className="min-w-56">
      <AccountDetails account={account} />
      <DropdownMenuSeparator />
      <WebAppMenuItem />
      <DropdownMenuSeparator />
      <LogoutMenuItem account={account} />
    </DropdownMenuContent>
  )
}

/**
 * Just the avatar: beside the Translation Hub button, the usage ring and Simple mode, the 320px
 * popup left a name a letter or two, and in Russian and Vietnamese not even the plan badge fit.
 * Hovering names the account and its plan; the menu still opens on the name, plan and email.
 */
function PopupAccountMenu({ account }: { account: AccountMenu }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [tooltipOpen, setTooltipOpen] = useState(false)

  return (
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      {/* The tooltip steps aside while the menu is open: both would sit under the avatar. */}
      <Tooltip open={tooltipOpen && !menuOpen} onOpenChange={setTooltipOpen}>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  aria-label={account.displayName}
                  className="flex shrink-0 cursor-pointer items-center rounded-md px-1.5 py-1 transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:bg-muted/70 data-[popup-open]:bg-muted"
                />
              }
            />
          }
        >
          <AccountAvatar account={account} />
        </TooltipTrigger>
        {/* Below, not above: the avatar sits on the popup's top edge. The plan is plain text,
            since the glass plan badge is made for light surfaces and blurs on the dark tooltip. */}
        <TooltipContent side="bottom" align="start">
          {account.displayName}
          {account.plan && <span className="text-background/60">{PLAN_LABEL[account.plan]}</span>}
        </TooltipContent>
      </Tooltip>
      <PopupAccountDropdownContent account={account} />
    </DropdownMenu>
  )
}

export function UserAccountMenuPopup() {
  const account = useUserAccountMenu()

  const avatar = <AccountAvatar account={account} />

  return match(account.state)
    .with(ACCOUNT_STATE.LOADING, () => <div className="flex items-center gap-2">{avatar}</div>)
    .with(ACCOUNT_STATE.GUEST, () => (
      <div className="flex items-center gap-2">
        {avatar}
        <Button
          ref={account.logInAnchorRef}
          size="xs"
          variant="outline"
          className="shrink-0"
          disabled={account.grantAccess.isPending}
          onClick={account.logIn}
        >
          {i18n.t("account.login")}
        </Button>
      </div>
    ))
    .with(ACCOUNT_STATE.AUTHED, () => <PopupAccountMenu account={account} />)
    .exhaustive()
}
