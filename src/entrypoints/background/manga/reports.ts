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
  // The reader may have turned it off since.
  if (await isAnalyticsEnabled()) await backgroundOrpcClient.manga.report({ reports })
}

async function report(entry: MangaReport) {
  // The API refuses all of a request for one that doesn't fit, such as a site without a name.
  if (!MangaReportSchema.safeParse(entry).success || !(await isAnalyticsEnabled())) return
  waiting.push(entry)
  if (waiting.length > 1) return
  // Those that don't get there are lost: nothing depends on them.
  setTimeout(() => void sendWaiting().catch(() => {}), SEND_AFTER_MS)
}

/**
 * The site of the page that sent a message. Null where nothing is reported: in a private window,
 * and on the reader's own computer or network. Also without a tab: Firefox gives none with the last
 * message of a tab that closes, and nothing tells then whether it was private. Not by the tab's
 * address: a page that is left tells of its last picture when the tab may be on another site already.
 */
function siteOf({ tab, url }: Sender): string | null {
  if (!tab || tab.incognito || !url) return null
  const address = new URL(url)
  return isLocalNetworkAddress(address) ? null : address.hostname
}

export async function reportPageRead(sender: Sender, read: MangaPageRead) {
  const site = siteOf(sender)
  if (site) await report({ kind: "page", site, ...read })
}

export async function reportAdaptation(
  sender: Sender,
  { result, ruleId }: { result: MangaAdaptation; ruleId: string | null },
) {
  const site = siteOf(sender)
  if (!site) return
  // Where the reader says there is no manga, which site it is says nothing of what to support.
  if (result === "declined") await report({ kind: "adaptation", result })
  else await report({ kind: "adaptation", site, ruleId, result })
}
