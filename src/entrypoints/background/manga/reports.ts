import type { MangaReport } from "@read-frog/api-contract"
import type { Browser } from "#imports"
import type { MangaAdaptation, MangaPageRead } from "@/utils/manga/protocol"
import { MangaReportSchema } from "@read-frog/api-contract"
import { isLocalNetworkAddress } from "@/utils/chat/web-urls"
import { backgroundOrpcClient } from "@/utils/orpc/background-client"
import { isAnalyticsEnabled } from "@/utils/orpc/client-context"

type Sender = Pick<Browser.runtime.MessageSender, "tab" | "url">

/**
 * The reports of this long go in one request. Until then they are in memory only, as they say which
 * manga sites someone reads, and the background is put to sleep after 30 seconds without a message.
 */
const SEND_AFTER_MS = 20_000

const waiting: MangaReport[] = []

async function sendWaiting() {
  const reports = waiting.splice(0)
  if (await isAnalyticsEnabled()) await backgroundOrpcClient.manga.report({ reports })
}

function report(entry: MangaReport) {
  // The API refuses all of a request for one that doesn't fit, such as a site without a name.
  if (!MangaReportSchema.safeParse(entry).success) return
  waiting.push(entry)
  if (waiting.length > 1) return
  // Those that don't get there are lost: nothing depends on them.
  setTimeout(() => void sendWaiting().catch(() => {}), SEND_AFTER_MS)
}

/**
 * The site of the page that sent a message. Null where nothing is reported: in a private window,
 * and on the reader's own computer or network. Not by the tab's address: a page that is left tells
 * of its last picture when the tab may be on another site already.
 */
function siteOf({ tab, url }: Sender): string | null {
  if (tab?.incognito || !url) return null
  const address = new URL(url)
  return isLocalNetworkAddress(address) ? null : address.hostname
}

export function reportPageRead(sender: Sender, read: MangaPageRead) {
  const site = siteOf(sender)
  if (site) report({ kind: "page", site, ...read })
}

export function reportAdaptation(
  sender: Sender,
  { result, ruleId }: { result: MangaAdaptation; ruleId: string | null },
) {
  const site = siteOf(sender)
  if (!site) return
  // Where the reader says there is no manga, which site it is says nothing of what to support.
  if (result === "declined") report({ kind: "adaptation", result })
  else report({ kind: "adaptation", site, ruleId, result })
}
