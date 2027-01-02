import { toastManager } from "@/components/ui/base-ui/toast"
import { getLocalConfig, setLocalConfig } from "@/utils/config/storage"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { isFeatureOn } from "@/utils/features"
import {
  keepFourFingerTapTaken,
  keepFourFingerTapWorks,
  wasFourFingerTapTaken,
} from "@/utils/four-finger-tap"
import { i18n } from "@/utils/i18n"

const TOAST_ID = "four-finger-tap-taken"
/** Someone who taps with four fingers and sees nothing tries again this soon. */
const NEXT_TRY_MS = 3000
/** The phone may be taking a screenshot, or leaving for another app. */
const WAIT_MS = 1000

async function changeGesture() {
  toastManager.close(TOAST_ID)
  const config = (await getLocalConfig()) ?? DEFAULT_CONFIG
  const { pageTranslation } = config
  await setLocalConfig({
    ...config,
    pageTranslation: {
      ...pageTranslation,
      gestures: { ...pageTranslation.gestures, page: "twoFingerDoubleTap" },
    },
  })
  toastManager.add({ type: "success", title: i18n.t("options.translation.gestures.page.changed") })
}

async function offerChange() {
  if (document.visibilityState !== "visible" || (await wasFourFingerTapTaken())) return
  const config = (await getLocalConfig()) ?? DEFAULT_CONFIG
  if (
    !isFeatureOn(config, "pageTranslation") ||
    config.pageTranslation.gestures.page !== "fourFingerTap"
  ) {
    return
  }
  await keepFourFingerTapTaken()
  toastManager.add({
    id: TOAST_ID,
    type: "info",
    // It comes once only.
    timeout: 0,
    title: i18n.t("options.translation.gestures.page.isTaken"),
    actionProps: {
      children: i18n.t("options.translation.gestures.page.change"),
      onClick: () => void changeGesture(),
    },
    data: { actionBelow: true },
  })
}

/**
 * Finds out that the phone's system takes four-finger taps, and offers the reader another gesture
 * for the page, once. To be told of each touch the system took, with the fingers the page had seen:
 * three or four of a tap with four. Three of them, once, are the phone's own gesture, such as the
 * one for a screenshot.
 */
export function watchFourFingerTapsTaken() {
  let lastAt = Number.NEGATIVE_INFINITY
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    handleTaken: (fingerCount: number) => {
      const now = performance.now()
      const isTap = fingerCount > 3 || now - lastAt < NEXT_TRY_MS
      lastAt = now
      if (isTap)
        timer ??= setTimeout(() => {
          timer = undefined
          void offerChange()
        }, WAIT_MS)
    },
    /** To be told of each four-finger tap that reached the page. */
    handleArrived: () => {
      clearTimeout(timer)
      timer = undefined
      lastAt = Number.NEGATIVE_INFINITY
      void keepFourFingerTapWorks()
    },
    stop: () => clearTimeout(timer),
  }
}
