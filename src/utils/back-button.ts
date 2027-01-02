/**
 * The phone's Back button, taken for as long as something of ours is open over the page: pressed,
 * it closes that instead of leaving the page. Which way depends on the browser, not on what it
 * has: Firefox 162 on Android has `CloseWatcher` too, and never gives it the button.
 */

interface CloseWatcherLike {
  onclose: (() => void) | null
  destroy: () => void
}

interface HistoryEntryLike {
  key: string
  url: string | null
  index: number
}

interface NavigationLike extends EventTarget {
  currentEntry: HistoryEntryLike | null
  entries: () => HistoryEntryLike[]
  traverseTo: (key: string) => unknown
}

interface NavigateEventLike extends Event {
  navigationType: string
  destination: { key: string }
}

interface EntryChangeEventLike extends Event {
  /** Null where only what the page keeps on its entry changed. */
  navigationType: string | null
  from: HistoryEntryLike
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
  /** The key of our entry, and of the page's under it, where Back goes. Null until ours is in. */
  entry: { ours: string; below: string } | null
  /** What the page made of ours with `replaceState`, taking it for its own. */
  replaced: { url: string; state: unknown } | null
}

let taker: HistoryTaker | null = null
/** Gave the button up unused: its entry is on its way out, with nobody having pressed Back. */
let leaving: HistoryTaker | null = null
/** Whose entry just came off, between the two events that tell of it. */
let cameOff: HistoryTaker | null = null
/** The entries the user has touched the page on. */
const touchedEntries = new Set<string>()
/** While the history is written to by us, not the page. */
let isWriting = false
let isListening = false

/**
 * Of Firefox 147 and Chrome 102. Without it nothing says which entry the page is on, ours or one of
 * its own, and taking ours off could take the page somewhere else. Back is left alone there.
 */
function getNavigation(): NavigationLike | undefined {
  return (window as { navigation?: NavigationLike }).navigation
}

function getCurrentKey(): string | undefined {
  return getNavigation()?.currentEntry?.key
}

/** Who put the entry in, if it is one of ours. */
function findTaker(key: string | undefined): HistoryTaker | undefined {
  return [leaving, taker].find((one) => one?.entry && one.entry.ours === key) ?? undefined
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
 * Leaves the page scrolled as it is when our entry comes off: right after its `popstate` the browser
 * takes the page back to where it was as ours went in. A frame callback still comes before the paint.
 */
function keepScrolled() {
  const { scrollX: left, scrollY: top } = window
  requestAnimationFrame(() => {
    if (window.scrollX === left && window.scrollY === top) return
    window.scrollTo({ left, top, behavior: "instant" })
  })
}

/**
 * Puts our entry in, once the user has touched the page on its own. Firefox's Back passes over an
 * entry nobody touched, so from ours it would leave the page: where the panel was opened from the
 * popup, on a page only scrolled so far.
 */
function pushEntry() {
  const below = getCurrentKey()
  if (!taker || !below || !touchedEntries.has(below) || findTaker(below)) return
  write(() => history.pushState(history.state, ""))
  taker.entry = { ours: getCurrentKey()!, below }
  taker.replaced = null
}

/** Says the user touched the page, or what we have open over it, which counts as the page. */
export function noteTouch() {
  const key = getCurrentKey()
  if (!key) return
  touchedEntries.add(key)
  pushEntry()
}

// The page never made our entry, and must not hear of it come or go: it would load or draw itself
// again for what is the same page. It listens on `window`, or its router on `navigation`.

function handleNavigate(event: Event) {
  const { navigationType, destination } = event as NavigateEventLike
  const isOursComingOff =
    navigationType === "traverse" && findTaker(getCurrentKey())?.entry?.below === destination.key
  if (isWriting || isOursComingOff) event.stopImmediatePropagation()
}

function handleEntryChange(event: Event) {
  const { navigationType, from } = event as EntryChangeEventLike
  if (isWriting) {
    event.stopImmediatePropagation()
  } else if (navigationType === "traverse") {
    const left = findTaker(from.key)
    if (!left || left.entry?.below !== getCurrentKey()) return
    event.stopImmediatePropagation()
    cameOff = left
  } else if (navigationType === "replace") {
    const ours = findTaker(getCurrentKey())
    if (ours) ours.replaced = { url: location.href, state: history.state }
  }
}

function handlePopState(event: Event) {
  const off = cameOff
  cameOff = null
  leaving = null
  if (!off) return
  event.stopImmediatePropagation()
  keepScrolled()
  const { replaced } = off
  if (replaced) write(() => history.replaceState(replaced.state, "", replaced.url))
  if (off === taker) {
    taker = null
    off.onBack()
  } else {
    // Taken again meanwhile.
    pushEntry()
  }
}

function takeBackByHistory(onBack: () => void, reopened: boolean): () => void {
  const navigation = getNavigation()
  if (!navigation) return () => {}
  if (!isListening) {
    isListening = true
    window.addEventListener("popstate", handlePopState, true)
    navigation.addEventListener("navigate", handleNavigate, true)
    navigation.addEventListener("currententrychange", handleEntryChange, true)
  }
  const ours: HistoryTaker = { onBack, entry: null, replaced: null }
  taker = ours
  const current = navigation.currentEntry
  const previous = reopened && current ? navigation.entries()[current.index - 1] : undefined
  if (current && previous && previous.url === current.url) {
    ours.entry = { ours: current.key, below: previous.key }
    // Ours went in on a touch there.
    touchedEntries.add(previous.key)
  } else {
    pushEntry()
  }

  return () => {
    if (taker !== ours) return
    taker = null
    // The page may have gone on from it, or be back from the browser's cache on the one below.
    if (!ours.entry || ours.entry.ours !== getCurrentKey()) return
    leaving = ours
    // Not `history.back()`, which takes back a frame of the page's that went on meanwhile.
    navigation.traverseTo(ours.entry.below)
  }
}
