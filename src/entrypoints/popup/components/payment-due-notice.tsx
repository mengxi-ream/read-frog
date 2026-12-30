import type { AccountPaymentDue } from "@/utils/payment-due"
import { BILLING_PAYMENT_DUE_TIME_ZONE } from "@read-frog/api-contract"
import { IconAlertCircle } from "@tabler/icons-react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"
import { PLAN_LABEL } from "@/components/badges/plan-badge"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/base-ui/alert"
import { Button } from "@/components/ui/base-ui/button"
import { usePaymentDue } from "@/components/user-account-menu/shared"
import { billingUrl } from "@/utils/error-action"
import { getUiLocale, i18n } from "@/utils/i18n"
import { openInNewTab } from "@/utils/navigation"
import {
  dismissPaymentDue,
  isPaymentDueDismissed,
  readSavedPaymentDue,
  saveLastPaymentDue,
} from "@/utils/payment-due"

const SAVED_QUERY_KEY = ["payment-due-saved"]

export function PaymentDueNotice() {
  const queryClient = useQueryClient()
  const { userId, paymentDue: answer } = usePaymentDue()
  const { data: saved } = useQuery({
    queryKey: SAVED_QUERY_KEY,
    queryFn: readSavedPaymentDue,
    // Extension storage only. Offline, a dismissal would otherwise not show until reconnecting.
    networkMode: "always",
  })

  useEffect(() => {
    if (answer === undefined) return
    void saveLastPaymentDue(answer && userId ? { ...answer, userId } : null).then(() =>
      queryClient.invalidateQueries({ queryKey: SAVED_QUERY_KEY }),
    )
  }, [answer, userId, queryClient])

  if (!saved) return null

  let paymentDue: AccountPaymentDue | null = null
  if (answer && userId) {
    paymentDue = { ...answer, userId }
  } else if (answer === undefined && (userId === undefined || userId === saved.last?.userId)) {
    // Billing answers well after the controls below can be clicked, and a notice arriving then
    // would push them out from under the pointer on every opening. The last answer holds its place.
    paymentDue = saved.last
  }
  if (!paymentDue || isPaymentDueDismissed(paymentDue, saved.dismissed)) return null
  const { dueBy, plan, url } = paymentDue

  const pay = async () => {
    // Before the tab, which closes the popup. The next popup would otherwise open by saying that
    // the renewal just paid had failed.
    await saveLastPaymentDue(null)
    await openInNewTab(url ?? billingUrl())
  }
  const dismiss = async () => {
    await dismissPaymentDue(paymentDue)
    await queryClient.invalidateQueries({ queryKey: SAVED_QUERY_KEY })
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
          <Button size="sm" onClick={() => void pay()}>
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
