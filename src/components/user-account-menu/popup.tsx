import { match } from "ts-pattern"
import { Button } from "@/components/ui/base-ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/base-ui/dropdown-menu"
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
 * Just the avatar, and nothing on hover: beside the Translation Hub button, the usage ring and
 * Simple mode, the popup (320px wide then) left a name a letter or two, and in Russian and
 * Vietnamese not even the plan badge fit. A click opens the menu, which shows the name, plan and
 * email.
 */
function PopupAccountMenu({ account }: { account: AccountMenu }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={account.displayName}
            className="flex shrink-0 cursor-pointer items-center rounded-md px-1.5 py-1 transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:bg-muted/70 data-[popup-open]:bg-muted"
          />
        }
      >
        <AccountAvatar account={account} />
      </DropdownMenuTrigger>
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
