import { match } from "ts-pattern"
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

// The same 32 px well as the rail's other buttons, around the round avatar.
const AVATAR_BUTTON_CLASS_NAME =
  "flex size-8 cursor-pointer items-center justify-center rounded-lg transition-colors outline-none hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default dark:hover:bg-secondary/50 data-[popup-open]:bg-secondary"

/**
 * The account at the bottom of the side panel's rail: just the avatar. A guest's logs in; a
 * signed-in one opens the account menu on `menuSide`, into the panel, away from the rail.
 */
export function UserAccountMenuSidePanel({ menuSide }: { menuSide: "left" | "right" }) {
  const account = useUserAccountMenu()
  const avatar = <AccountAvatar account={account} />

  return match(account.state)
    .with(ACCOUNT_STATE.LOADING, () => (
      <div className="flex size-8 items-center justify-center">{avatar}</div>
    ))
    .with(ACCOUNT_STATE.GUEST, () => (
      <button
        ref={account.logInAnchorRef}
        type="button"
        className={AVATAR_BUTTON_CLASS_NAME}
        disabled={account.grantAccess.isPending}
        onClick={account.logIn}
        title={i18n.t("account.login")}
        aria-label={i18n.t("account.login")}
      >
        {avatar}
      </button>
    ))
    .with(ACCOUNT_STATE.AUTHED, () => (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className={AVATAR_BUTTON_CLASS_NAME}
              aria-label={account.displayName}
            />
          }
        >
          {avatar}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side={menuSide} className="min-w-56">
          <AccountDetails account={account} />
          <DropdownMenuSeparator />
          <WebAppMenuItem />
          <DropdownMenuSeparator />
          <LogoutMenuItem account={account} />
        </DropdownMenuContent>
      </DropdownMenu>
    ))
    .exhaustive()
}
