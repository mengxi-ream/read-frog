import { useAtomValue } from "jotai"
import { useEffect, useState } from "react"
import { useUserSettled } from "@/hooks/use-user-settled"
import { configAtom } from "@/utils/atoms/config"
import { sendMessage } from "@/utils/message"
import { matchSiteIntro } from "@/utils/site-intro/registry"
import { isBrowserPdfViewer } from "../pdf-viewer-button/hand-off"
import { isOverIntroCard, SiteIntroCard } from "./card"

type Stage = "waiting" | "shown" | "done"

/**
 * A card that introduces a feature on the kind of site it helps with: the MCP server on
 * ChatGPT and Claude, PDF translation on paper sites, the EPUB reader on ebook sites, saving
 * words on dictionary sites (src/utils/site-intro/registry.ts). It waits for someone to
 * settle on the page, then asks the background, which keeps the rules across tabs: at most
 * two showings of a feature, none once its button was clicked, a week between any two cards.
 * One try per page: a card turned down isn't asked for again until the next page load.
 */
export default function SiteIntro() {
  const config = useAtomValue(configAtom)
  // The side UI mounts once per page load. A single-page app's navigation keeps the site,
  // which is all the intro goes by. A PDF in the browser's own viewer gets no card: the PDF
  // button (../pdf-viewer-button) sits in the card's corner and opens this PDF in Read Frog.
  const [intro] = useState(() =>
    isBrowserPdfViewer() ? undefined : matchSiteIntro(window.location.hostname),
  )
  const [stage, setStage] = useState<Stage>("waiting")
  const enabled = config.siteIntros.enabled
  // The cards don't follow the Simple mode feature switches, on purpose: the dictionary card
  // shows with Custom AI Actions off too. Tips have a switch of their own, in Simple mode › Tips,
  // which is what turns them off. MengXi's decision.
  const wanted = !!intro && enabled && !intro.isKnown?.(config)
  const settled = useUserSettled(wanted && stage === "waiting", isOverIntroCard)

  useEffect(() => {
    if (!settled || !intro) {
      return
    }
    sendMessage("claimSiteIntro", { introId: intro.id })
      .then((granted) => setStage(granted ? "shown" : "done"))
      .catch(() => setStage("done"))
  }, [settled, intro])

  // Turned off in the options page while the card is up: it goes at once.
  if (stage !== "shown" || !intro || !enabled) {
    return null
  }
  return <SiteIntroCard intro={intro} onDone={() => setStage("done")} />
}
