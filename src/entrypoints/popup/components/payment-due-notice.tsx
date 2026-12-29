import { BILLING_PAYMENT_DUE_TIME_ZONE } from "@read-frog/api-contract"
import { IconAlertCircle } from "@tabler/icons-react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { storage } from "#imports"
import { PLAN_LABEL } from "@/components/badges/plan-badge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/base-ui/alert"
import { Button } from "@/components/ui/base-ui/button"
import { usePaymentDue } from "@/components/user-account-menu/shared"
import { billingUrl } from "@/utils/error-action"
import { getUiLocale, i18n } from "@/utils/i18n"
import { openInNewTab } from "@/utils/navigation"

const DISMISSED_KEY = "local:paymentDueDismissed" as const
const DISMISSED_QUERY_KEY = ["payment-due-dismissed"]

/** Says that a renewal failed and by when to pay it, until it is paid or the notice is closed. */
export function PaymentDueNotice() {
  const queryClient = useQueryClient()
  const paymentDue = usePaymentDue()
  const { data: dismissed } = useQuery({
    queryKey: DISMISSED_QUERY_KEY,
    queryFn: () => storage.getItem<string>(DISMISSED_KEY),
  })

  if (!paymentDue || dismissed === undefined) return null
  const { dueBy, plan, url, userId } = paymentDue
  // Every deadline is the end of a day, so two accounts can share one.
  const dismissalId = `${userId}:${dueBy.toISOString()}`
  if (dismissed === dismissalId) return null

  const dismiss = async () => {
    await storage.setItem(DISMISSED_KEY, dismissalId)
    await queryClient.invalidateQueries({ queryKey: DISMISSED_QUERY_KEY })
  }
  const locale = getUiLocale()
  const date = new Intl.DateTimeFormat(locale, {
    // Chrome has no Azerbaijani month names and would write "2027 M01 5".
    dateStyle: locale === "az" ? "short" : "medium",
    timeZone: BILLING_PAYMENT_DUE_TIME_ZONE,
  }).format(dueBy)

  return (
    <Alert variant="warning">
      <IconAlertCircle />
      <AlertTitle>{i18n.t("popup.paymentDue.title", [PLAN_LABEL[plan]])}</AlertTitle>
      <AlertDescription>
        {i18n.t("popup.paymentDue.description", [date])}
        <div className="mt-2 flex flex-wrap gap-1">
          <Button size="sm" onClick={() => void openInNewTab(url ?? billingUrl())}>
            {i18n.t("popup.paymentDue.action")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void dismiss()}>
            {i18n.t("popup.paymentDue.dismiss")}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  )
}
