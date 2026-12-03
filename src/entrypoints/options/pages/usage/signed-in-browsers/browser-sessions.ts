/**
 * What a session's user agent says about the browser that holds it: enough to
 * tell the reader's own browsers apart ("Chrome · macOS", "Safari · iPhone"),
 * nothing more. Chromium browsers that present themselves as Chrome (Brave,
 * Arc) read as Chrome, and an iPad asking for the desktop site reads as macOS.
 *
 * Ported from the website's Settings › Profile list, which shows the same
 * sessions; keep the two in step.
 */
export interface BrowserSummary {
  /** "Chrome · macOS", or null when the user agent names neither. */
  label: string | null
  mobile: boolean
}

// Order matters: Edge and Opera also say Chrome, and Chrome also says Safari.
const BROWSERS: [RegExp, string][] = [
  [/\bEdg(?:e|A|iOS)?\//, "Edge"],
  [/\bOPR\/|\bOPiOS\//, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\bFirefox\/|\bFxiOS\//, "Firefox"],
  [/\bChrome\/|\bCriOS\//, "Chrome"],
  [/\bSafari\//, "Safari"],
]

// Order matters: an iPhone or iPad says "like Mac OS X", and Android says Linux.
const SYSTEMS: [RegExp, string][] = [
  [/\biPhone\b/, "iPhone"],
  [/\biPad\b/, "iPad"],
  [/\bAndroid\b/, "Android"],
  [/\bWindows\b/, "Windows"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bMacintosh\b|\bMac OS X\b/, "macOS"],
  [/\bLinux\b/, "Linux"],
]

const MOBILE = /\biPhone\b|\biPad\b|\bAndroid\b|\bMobile\b/

export function summarizeUserAgent(userAgent: string | null | undefined): BrowserSummary {
  if (!userAgent) {
    return { label: null, mobile: false }
  }

  const name = (table: [RegExp, string][]) =>
    table.find(([pattern]) => pattern.test(userAgent))?.[1]
  const parts = [name(BROWSERS), name(SYSTEMS)].filter(Boolean)

  return {
    label: parts.length > 0 ? parts.join(" · ") : null,
    mobile: MOBILE.test(userAgent),
  }
}

interface ListedSession {
  id: string
  updatedAt: Date | string
}

/** The reader's own browser first, then the most recently used. */
export function sortSessions<T extends ListedSession>(sessions: T[], currentId: string): T[] {
  const lastUsed = (session: T) => new Date(session.updatedAt).getTime()
  return [...sessions].sort((a, b) => {
    if (a.id === currentId) return -1
    if (b.id === currentId) return 1
    return lastUsed(b) - lastUsed(a)
  })
}

const DAY_MS = 86_400_000

/** The calendar day `date` falls on in the browser's own zone, as a whole day count. */
function localDayNumber(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS
}

/**
 * How many calendar days ago, in the browser's own zone, a session was last
 * used: 0 for today. better-auth moves `updatedAt` forward at most once every
 * 24 hours, so it can trail by up to a day, and the reader's own browser is in
 * use now whatever it says. A time ahead of `now`, from a skewed clock, is today.
 */
export function daysSinceLastActive(updatedAt: Date, now: Date, isCurrent: boolean): number {
  if (isCurrent) return 0
  return Math.max(0, localDayNumber(now) - localDayNumber(updatedAt))
}
