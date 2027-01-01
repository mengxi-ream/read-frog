import type { HotkeyChord } from "@tanstack/hotkeys"
import type { DifficultWordsView } from "./session"
import type { DifficultWordsSurface } from "@/utils/difficult-words/types"
import { HotkeyManager } from "@tanstack/hotkeys"
import { useAtomValue, useSetAtom, useStore } from "jotai"
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { toastManager } from "@/components/ui/base-ui/toast"
import { ANALYTICS_FEATURE, ANALYTICS_SURFACE } from "@/types/analytics"
import { createFeatureUsageContext, trackFeatureUsed } from "@/utils/analytics"
import { UNKNOWN_FEATURE_PROVIDER } from "@/utils/analytics-provider"
import { supportsHighlightApi } from "@/utils/annotate/marks"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { getDifficultWordsShortcut } from "@/utils/constants/difficult-words"
import { difficultWordsTab, useDifficultWordsSignedIn } from "@/utils/difficult-words/tab-state"
import { i18n } from "@/utils/i18n"
import { layoutQueries } from "@/utils/layout-calls/queries"
import { createLogger } from "@/utils/logging/logger"
import { onMessage, sendMessage } from "@/utils/message"
import { isShortcutEmpty, isValidShortcut } from "@/utils/shortcut"
import { useAnnotation } from "../annotation/provider"
import { onSelectionLookup } from "../selection-lookups"
import { difficultWordRequestAtom } from "./atoms"
import { DifficultWordCard } from "./card"
import { KnownCheck } from "./known-check"
import { LevelPicker } from "./level-picker"
import { bindPageButton } from "./page-button"
import { DifficultWordsSession, showSignInRequiredNotice } from "./session"
import { SpotCheck, SpotCheckStart } from "./spot-check"

const log = createLogger("selection/difficult-words")

const EMPTY_VIEW: DifficultWordsView = {
  card: null,
  check: null,
  levelLang: null,
  spotCheck: null,
  spotCheckWaiting: false,
}
const subscribeNothing = () => () => {}
const getEmptyView = () => EMPTY_VIEW

/** Remembers for the tab whether marking is on, so the pages it loads next on the site mark too. */
function rememberForTab(enabled: boolean) {
  void sendMessage("setDifficultWordsTabMarking", { enabled }).catch(() => {})
}

/**
 * Difficult-word marking in this tab: switched on from the popup, the
 * floating button, its key or a page of readfrog.app, and off again the same ways. Like page
 * translation, it stays on as the reader scrolls and moves on to other pages
 * of the site, until they switch it off: each page the tab loads there starts
 * it again. The marks are the page's, so only the top frame runs them; the
 * book sections of the readfrog.app ebook reader, frames of the page, mark
 * their own words and leave the rest to it.
 */
export function DifficultWords() {
  if (window !== window.top) return null
  return <DifficultWordsRuntime />
}

function DifficultWordsRuntime() {
  const store = useStore()
  const difficultWordsConfig = useAtomValue(configFieldsAtomMap.difficultWords)
  const annotation = useAnnotation()
  const setRequest = useSetAtom(difficultWordRequestAtom)
  const [session, setSession] = useState<DifficultWordsSession | null>(null)
  const sessionRef = useRef<DifficultWordsSession | null>(null)
  const startingRef = useRef(false)
  const annotationRef = useRef(annotation)

  useLayoutEffect(() => {
    annotationRef.current = annotation
  })

  const view = useSyncExternalStore(
    session?.subscribe ?? subscribeNothing,
    session?.getView ?? getEmptyView,
    getEmptyView,
  )

  /**
   * Stops marking. `keepForTab`: the page is going, not the reader switching
   * it off, so the tab's next page (or this one, mounted again) marks too.
   */
  const disable = useEffectEvent((keepForTab = false) => {
    if (!keepForTab) rememberForTab(false)
    const current = sessionRef.current
    if (!current) return
    sessionRef.current = null
    current.dispose()
    setSession(null)
    difficultWordsTab.update({ enabled: false, count: 0 })
  })

  /** The reader switches marking off, however they do it. */
  const switchOff = useEffectEvent(() => {
    sessionRef.current?.noteLevelDismissed("scan_off")
    disable()
  })

  /**
   * Starts marking: `surface`, where the reader switched it on; `null`, as the
   * page loads in a tab marking. A tab that can no longer mark (signed out, a
   * page shown in translation only) says why once, and stops marking.
   */
  const enable = useEffectEvent(async (surface: DifficultWordsSurface | null) => {
    if (sessionRef.current || startingRef.current) return
    const restoring = surface === null
    const cannotStart = () => {
      if (restoring) rememberForTab(false)
    }
    if (!store.get(configAtom).difficultWords.enabled) {
      cannotStart()
      return
    }
    if (!supportsHighlightApi()) {
      toastManager.add({ type: "error", title: i18n.t("difficultWords.unsupportedBrowser") })
      cannotStart()
      return
    }

    startingRef.current = true
    try {
      const [signedIn, translated] = await Promise.all([
        sendMessage("getDifficultWordsSignedIn", undefined).catch(() => true),
        sendMessage("getEnablePageTranslationFromContentScript", undefined).catch(() => false),
      ])
      if (!signedIn) {
        showSignInRequiredNotice()
        cannotStart()
        return
      }
      const config = store.get(configAtom)
      // What is on the page is the reader's own language then: nothing to mark.
      if (translated && config.pageTranslation.mode === "translationOnly") {
        toastManager.add({
          type: "warning",
          title: i18n.t("difficultWords.translationOnlyUnavailable"),
        })
        cannotStart()
        return
      }

      const next = new DifficultWordsSession({
        getConfig: () => store.get(configAtom),
        frames: {
          send: (target, command) => {
            void sendMessage("sendDifficultWordsFrameCommand", { target, command }).catch(() => {})
          },
        },
        setRequest,
        isAnnotationMode: () => annotationRef.current.mode,
        annotate: (selection) =>
          annotationRef.current.annotate(selection, ANALYTICS_SURFACE.ANNOTATION_MODE),
        // Out of a scanner callback: the session is not torn down under it.
        onRestricted: () => queueMicrotask(() => disable()),
        onCountChange: (count) => difficultWordsTab.update({ count }),
      })
      sessionRef.current = next
      next.start()
      setSession(next)
      difficultWordsTab.update({ enabled: true, count: 0 })
      if (!restoring) rememberForTab(true)

      if (surface) {
        void trackFeatureUsed({
          ...createFeatureUsageContext(ANALYTICS_FEATURE.DIFFICULT_WORDS, surface),
          ...UNKNOWN_FEATURE_PROVIDER,
          outcome: "success",
          target_language: config.language.targetCode,
        })
      }
    } catch (error) {
      log.error("Failed to start", { error })
    } finally {
      startingRef.current = false
    }
  })

  const setEnabled = useEffectEvent(
    async (enabled: boolean, surface: DifficultWordsSurface | null) => {
      if (enabled) await enable(surface)
      else switchOff()
    },
  )

  const toggleFromShortcut = useEffectEvent(() => {
    void setEnabled(!sessionRef.current, ANALYTICS_SURFACE.SHORTCUT)
  })

  const applyLemmaChange = useEffectEvent(
    (change: Parameters<DifficultWordsSession["applyLemmaChange"]>[0]) => {
      sessionRef.current?.applyLemmaChange(change)
    },
  )

  const applyThresholdChange = useEffectEvent(
    (change: Parameters<DifficultWordsSession["applyThresholdChange"]>[0]) => {
      // A layout's cards show the level too (its vocab.profile function),
      // marking or not. Here, and not in a listener of their own: a page can
      // have only one for a kind of message.
      if (change.kind === "level" || change.kind === "notLearning") {
        layoutQueries.levelsChanged()
      }
      sessionRef.current?.applyThresholdChange(change)
    },
  )

  const receiveFrameEvent = useEffectEvent(
    (...args: Parameters<DifficultWordsSession["receiveFrameEvent"]>) => {
      // The key pressed with the focus in a book section, which the page's key never sees.
      if (args[2].kind === "toggle") {
        toggleFromShortcut()
        return
      }
      sessionRef.current?.receiveFrameEvent(...args)
    },
  )

  const restore = useEffectEvent(async () => {
    const marking = await sendMessage("getDifficultWordsTabMarking", undefined).catch(() => false)
    if (marking) await enable(null)
  })

  useEffect(() => {
    const uninstall = difficultWordsTab.install((enabled, surface) => {
      void setEnabled(enabled, surface)
    })
    const removeListeners = [
      onMessage("getDifficultWordsState", () => difficultWordsTab.getState()),
      onMessage("setDifficultWordsEnabled", async (message) => {
        await setEnabled(message.data.enabled, ANALYTICS_SURFACE.POPUP)
        return difficultWordsTab.getState()
      }),
      onMessage("difficultWordLemmaChanged", (message) => {
        applyLemmaChange(message.data)
      }),
      onMessage("difficultWordsThresholdChanged", (message) => {
        applyThresholdChange(message.data)
      }),
      onMessage("difficultWordsFrameEvent", (message) => {
        const { frameId, instance, event } = message.data
        receiveFrameEvent(frameId, instance, event)
      }),
    ]
    const unbindPageButton = bindPageButton((enabled, surface) => setEnabled(enabled, surface))
    const unsubscribeLookups = onSelectionLookup((lookup) => {
      if (lookup) sessionRef.current?.onSelectionLookup(lookup)
    })
    // On in this tab before the page loaded, or before this UI was mounted again.
    // A page Chrome prerenders runs this before it is shown, while the tab
    // does not count it as its page yet: it asks once shown.
    const onShown = () => void restore()
    // Not in TypeScript's DOM types yet.
    if ((document as Document & { prerendering?: boolean }).prerendering === true) {
      document.addEventListener("prerenderingchange", onShown, { once: true })
    } else {
      void restore()
    }
    // Back from the back/forward cache, still marking: the tab forgot it as it
    // left the site, and the pages it opens next on it mark too.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && sessionRef.current) rememberForTab(true)
    }
    window.addEventListener("pageshow", onPageShow)
    return () => {
      uninstall()
      for (const remove of removeListeners) remove()
      unsubscribeLookups()
      document.removeEventListener("prerenderingchange", onShown)
      window.removeEventListener("pageshow", onPageShow)
      disable(true)
      // Last: the page is told marking stopped.
      unbindPageButton()
    }
  }, [])

  // Switched off in settings: the marks go with it.
  useEffect(() => {
    if (!difficultWordsConfig.enabled) switchOff()
  }, [difficultWordsConfig.enabled])

  // The key is taken from the page only for a signed-in reader. On, it can
  // always be switched off, whatever became of the account.
  const canStart = useDifficultWordsSignedIn(difficultWordsConfig.enabled).data === true
  const shortcut =
    difficultWordsConfig.enabled && (session !== null || canStart)
      ? getDifficultWordsShortcut(difficultWordsConfig)
      : ""
  useEffect(() => {
    if (isShortcutEmpty(shortcut) || !isValidShortcut(shortcut)) return undefined
    const registration = HotkeyManager.getInstance().register(
      shortcut as HotkeyChord,
      () => toggleFromShortcut(),
      { ignoreInputs: true, preventDefault: true, stopPropagation: true },
    )
    return () => registration.unregister()
  }, [shortcut])

  if (!session) return null
  const card = view.card

  return (
    <>
      <DifficultWordCard
        open={view.card !== null}
        anchor={view.card?.anchor ?? null}
        mountKey={view.card?.key ?? 0}
        onClose={session.closeCard}
        onKnown={session.markCardKnown}
        onSave={(outcome) => {
          // The card that was pressed: the save may end after another word's opened.
          if (card) session.onCardSave(card.mark, outcome)
        }}
        isOverMark={session.isOverMark}
      />
      {view.check && (
        <KnownCheck
          rect={view.check.rect}
          onPress={session.markCheckKnown}
          onPointerEnter={session.checkPointerEnter}
          onPointerLeave={session.checkPointerLeave}
        />
      )}
      {view.levelLang && (
        <LevelPicker
          key={view.levelLang}
          lang={view.levelLang}
          onPick={session.pickLevel}
          onPickNotLearning={session.pickNotLearning}
          onDismiss={session.dismissLevel}
        />
      )}
      {view.spotCheckWaiting && (
        <SpotCheckStart
          onSettled={session.startSpotCheck}
          subscribeActivity={session.subscribeFrameActivity}
        />
      )}
      {view.spotCheck && (
        <SpotCheck
          check={view.spotCheck}
          onAnswer={session.answerSpotCheck}
          onDismiss={session.dismissSpotCheck}
        />
      )}
    </>
  )
}
