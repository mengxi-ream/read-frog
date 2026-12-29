import { useId } from "react"
import { match } from "ts-pattern"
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
  RetryCheckButton,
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
 * Simple mode, the 320px popup left a name a letter or two, and in Russian and Vietnamese not
 * even the plan badge fit. A click opens the menu, which shows the name, plan and email.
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

/**
 * The reason is the button's tooltip: written out, it doesn't fit beside the button in the 320px
 * popup in any language. The tooltip and the hidden line are taken away while a retry runs, so a
 * second failure can be seen and is read out again. The tooltip loses its content rather than
 * closing: a closed one misses the pointer leaving, and would come back with nothing hovered.
 */
function PopupCheckFailed({ account }: { account: AccountMenu }) {
  const reasonId = useId()
  const reason = i18n.t("account.checkFailed")

  return (
    <div className="relative flex items-center gap-1.5">
      <AccountAvatar account={account} hasError />
      <Tooltip>
        <TooltipTrigger
          closeOnClick={false}
          render={<RetryCheckButton account={account} size="xs" aria-describedby={reasonId} />}
        />
        {!account.isRetryingCheck && <TooltipContent side="bottom">{reason}</TooltipContent>}
      </Tooltip>
      {!account.isRetryingCheck && (
        <p id={reasonId} role="alert" className="sr-only">
          {reason}
        </p>
      )}
    </div>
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
    .with(ACCOUNT_STATE.CHECK_FAILED, () => <PopupCheckFailed account={account} />)
    .with(ACCOUNT_STATE.AUTHED, () => <PopupAccountMenu account={account} />)
    .exhaustive()
}
