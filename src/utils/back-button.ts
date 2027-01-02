/**
 * The phone's Back button, taken for as long as something of ours is open over the page: pressed,
 * it closes that instead of leaving the page. Which way depends on the browser, not on what it
 * has: Firefox 162 on Android has `CloseWatcher` too, and never gives it the button.
 */

interface CloseWatcherLike {
  onclose: (() => void) | null
  destroy: () => void
}

/** Of Firefox 147 and Chrome 102. */
interface NavigationLike extends EventTarget {
  currentEntry: { key: string; url: string | null; index: number } | null
  entries: () => Array<{ key: string; url: string | null }>
}

interface NavigateEventLike extends Event {
  navigationType: string
  destination?: { key: string }
}

/**
 * Calls `onBack` once when Back is pressed with the focus in this frame, where the browser has a
 * `CloseWatcher` that hears it. Returns what gives the button up; null where there is none.
 */
export function takeBackInFrame(onBack: () => void): (() => void) | null {
  if (import.meta.env.BROWSER === "firefox") return null
  const { CloseWatcher } = globalThis as { CloseWatcher?: new () => CloseWatcherLike }
  if (!CloseWatcher) return null
  const watcher = new CloseWatcher()
  watcher.onclose = onBack
  return () => {
    watcher.onclose = null
    watcher.destroy()
  }
}

/**
 * Calls `onBack` once when Back is pressed in the page. Returns what gives the button up unused.
 * `reopened`: the page was loaded again with this open, and may have its history entry already.
 */
export function takeBack(onBack: () => void, { reopened = false } = {}): () => void {
  return takeBackInFrame(onBack) ?? takeBackByHistory(onBack, reopened)
}

/* Without a CloseWatcher: an entry of ours on top of the page's own, for Back to take off. */

interface HistoryTaker {
  onBack: () => void
  /** The entry Back goes to from ours. Null while ours is not there yet. */
  below: string | null
  /** What the page had set for that entry, which must not scroll it as Back reaches it. */
  scrollRestoration: ScrollRestoration
  /** `history.length` with ours on top: where there is no `navigation`, another says the page went on. */
  length: number
  /** What the page made of ours with `replaceState`, taking it for its own. */
  replaced: { url: string; state: unknown } | null
}

let taker: HistoryTaker | null = null
/** Gave the button up unused: its entry is on its way out, with nobody having pressed Back. */
let leaving: HistoryTaker | null = null
/** The entries the user has touched the page on. */
const touchedEntries = new Set<string>()
/** While the history is written to by us, not the page. */
let isWriting = false
let isListening = false

function getNavigation(): NavigationLike | undefined {
  return (window as { navigation?: NavigationLike }).navigation
}

function getCurrentEntry(): string {
  return getNavigation()?.currentEntry?.key ?? "unnamed"
}

function write(change: () => void) {
  isWriting = true
  try {
    change()
  } finally {
    isWriting = false
  }
}

/**
 * Puts our entry in, once the user has touched the page on its own. Firefox's Back passes over an
 * entry nobody touched, so from ours it would leave the page: where the panel was opened from the
 * popup, on a page only scrolled so far.
 */
function pushEntry() {
  if (taker?.below !== null || leaving || !touchedEntries.has(getCurrentEntry())) return
  taker.below = getCurrentEntry()
  taker.scrollRestoration = history.scrollRestoration
  taker.replaced = null
  history.scrollRestoration = "manual"
  write(() => history.pushState(history.state, ""))
  history.scrollRestoration = taker.scrollRestoration
  taker.length = history.length
}

/** Finds a push of the page's where no event tells of it: Firefox before 147. */
function noticePush() {
  if (!getNavigation() && taker && history.length !== taker.length) taker.below = null
}

/** Says the user touched the page, or what we have open over it, which counts as the page. */
export function noteTouch() {
  noticePush()
  touchedEntries.add(getCurrentEntry())
  pushEntry()
}

/** Whether going to `entry` is only our entry coming off. */
function comesOff(entry: string | undefined): boolean {
  return leaving !== null || (taker !== null && taker.below === entry)
}

// The page never made our entry, and must not hear of it come or go: it would load or draw itself
// again for what is the same page. It listens on `window`, or its router on `navigation`.

function handlePopState(event: Event) {
  noticePush()
  if (!comesOff(getCurrentEntry())) return
  event.stopImmediatePropagation()
  const off = leaving ?? taker!
  history.scrollRestoration = off.scrollRestoration
  const { replaced } = off
  if (replaced) write(() => history.replaceState(replaced.state, "", replaced.url))
  if (leaving) {
    leaving = null
    // Taken again meanwhile.
    pushEntry()
    return
  }
  taker = null
  off.onBack()
}

function handleNavigate(event: Event) {
  const { navigationType, destination } = event as NavigateEventLike
  if (isWriting || (navigationType === "traverse" && comesOff(destination?.key))) {
    event.stopImmediatePropagation()
  }
}

function handleEntryChange(event: Event) {
  const { navigationType } = event as NavigateEventLike
  if (isWriting || (navigationType === "traverse" && comesOff(getCurrentEntry()))) {
    event.stopImmediatePropagation()
    return
  }
  const ours = leaving ?? taker
  if (!ours || ours.below === null) return
  if (navigationType === "replace") ours.replaced = { url: location.href, state: history.state }
  // The page went on by itself, as a video site does to the next video, or back past ours. Back is
  // still ours first, from the next touch on.
  else ours.below = null
}

function takeBackByHistory(onBack: () => void, reopened: boolean): () => void {
  if (!isListening) {
    isListening = true
    window.addEventListener("popstate", handlePopState, true)
    getNavigation()?.addEventListener("navigate", handleNavigate, true)
    getNavigation()?.addEventListener("currententrychange", handleEntryChange, true)
  }
  const ours: HistoryTaker = {
    onBack,
    below: null,
    scrollRestoration: history.scrollRestoration,
    length: history.length,
    replaced: null,
  }
  taker = ours
  const current = getNavigation()?.currentEntry
  const previous = reopened && current ? getNavigation()?.entries()[current.index - 1] : undefined
  if (previous && previous.url === current?.url) {
    ours.below = previous.key
    // Ours went in on a touch there.
    touchedEntries.add(previous.key)
  } else {
    pushEntry()
  }

  return () => {
    if (taker !== ours) return
    noticePush()
    taker = null
    if (ours.below === null) return
    leaving = ours
    history.back()
  }
}
