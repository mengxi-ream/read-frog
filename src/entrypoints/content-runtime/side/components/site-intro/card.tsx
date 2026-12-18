import type { KeyboardEvent } from "react"
import type { SiteIntroAction } from "@/types/analytics"
import type { SiteIntro, SiteIntroCopy } from "@/utils/site-intro/registry"
import { IconArrowUpRight, IconX } from "@tabler/icons-react"
import { useId } from "react"
import { browser } from "#imports"
import readFrogLogo from "@/assets/icons/read-frog.png?url&no-inline"
import { Button } from "@/components/ui/base-ui/button"
import { UNASKED_CARD_Z_INDEX } from "@/utils/constants/selection-overlay-layers"
import { i18n } from "@/utils/i18n"
import { CLEAR_OF_IN_PAGE_PANEL, readInPagePanelLeft } from "@/utils/in-page-panel"
import { sendMessage } from "@/utils/message"
import { buildSiteIntrosSettingRoute } from "@/utils/navigation"
import { INTRO_ART_CSS } from "./art-css"
import { INTRO_SCENES } from "./scenes"

const readFrogLogoUrl = new URL(readFrogLogo, browser.runtime.getURL("/")).href

// The top right, under a site's own top bar: on ChatGPT, that covers none of its controls.
const CARD_TOP = 72
const CARD_RIGHT = 16
const CARD_WIDTH = 384
/** How far down the card can reach: Russian, with a title and description that both wrap. */
const CARD_MAX_HEIGHT = 200
/** Room around the card the pointer must also stay out of. */
const POINTER_MARGIN = 24

/** Whether a pointer at (x, y) is where the card would show, or close to it. */
export function isOverIntroCard(x: number, y: number): boolean {
  return (
    x >= (readInPagePanelLeft() ?? window.innerWidth) - CARD_RIGHT - CARD_WIDTH - POINTER_MARGIN &&
    y >= CARD_TOP - POINTER_MARGIN &&
    y <= CARD_TOP + CARD_MAX_HEIGHT + POINTER_MARGIN
  )
}

interface IntroText {
  title: string
  description: string
  action: string
}

// Spelled out key by key, so every one is checked against the locales.
const INTRO_TEXT: Record<SiteIntroCopy, () => IntroText> = {
  mcpChatgpt: () => ({
    title: i18n.t("siteIntro.mcpChatgpt.title"),
    description: i18n.t("siteIntro.mcpChatgpt.description"),
    action: i18n.t("siteIntro.mcpChatgpt.action"),
  }),
  mcpClaude: () => ({
    title: i18n.t("siteIntro.mcpClaude.title"),
    description: i18n.t("siteIntro.mcpClaude.description"),
    action: i18n.t("siteIntro.mcpClaude.action"),
  }),
  paper: () => ({
    title: i18n.t("siteIntro.paper.title"),
    description: i18n.t("siteIntro.paper.description"),
    action: i18n.t("siteIntro.paper.action"),
  }),
  ebook: () => ({
    title: i18n.t("siteIntro.ebook.title"),
    description: i18n.t("siteIntro.ebook.description"),
    action: i18n.t("siteIntro.ebook.action"),
  }),
  dictionary: () => ({
    title: i18n.t("siteIntro.dictionary.title"),
    description: i18n.t("siteIntro.dictionary.description"),
    action: i18n.t("siteIntro.dictionary.action"),
  }),
}

/**
 * The card: the feature's scene from the website beside a title, a line on what it does, its
 * button and "Hide tips". It stays until someone closes it. "Hide tips" opens the
 * switch that turns every card off, for them to flip, and puts this card away.
 */
export function SiteIntroCard({ intro, onDone }: { intro: SiteIntro; onDone: () => void }) {
  const titleId = useId()
  const text = INTRO_TEXT[intro.copy]()
  const Scene = INTRO_SCENES[intro.id]

  function finish(action: SiteIntroAction) {
    void sendMessage("reportSiteIntroAction", { introId: intro.id, action })
    onDone()
  }

  function handleOpen() {
    void sendMessage("openPage", { url: intro.href, active: true })
    finish("open")
  }

  function handleNever() {
    void sendMessage("openOptionsPage", { route: buildSiteIntrosSettingRoute() })
    finish("never")
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.stopPropagation()
      finish("close")
    }
  }

  return (
    <aside
      aria-labelledby={titleId}
      data-testid="site-intro"
      className="rf-intro-enter fixed print:hidden"
      style={{
        top: CARD_TOP,
        right: CARD_RIGHT,
        marginRight: CLEAR_OF_IN_PAGE_PANEL,
        zIndex: UNASKED_CARD_Z_INDEX,
      }}
      onKeyDown={handleKeyDown}
    >
      <style>{INTRO_ART_CSS}</style>
      <div
        className="relative flex gap-3.5 rounded-xl border bg-popover p-2 pr-3 font-sans text-popover-foreground shadow-lg"
        style={{ width: CARD_WIDTH }}
      >
        <div
          aria-hidden
          className="rf-art relative h-[112px] w-[120px] shrink-0 self-center overflow-hidden rounded-lg"
        >
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 scale-[0.8]">
            <Scene />
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col pt-1.5 pb-0.5">
          <div className="flex items-center gap-1.5 text-xs leading-none text-muted-foreground">
            <img src={readFrogLogoUrl} alt="" className="size-3.5 rounded-full" />
            {i18n.t("name")}
          </div>
          <p
            id={titleId}
            className="mt-2 pr-5 text-sm leading-snug font-semibold tracking-[-0.01em]"
          >
            {text.title}
          </p>
          <p className="mt-1 text-[13px] leading-[1.45] text-muted-foreground">
            {text.description}
          </p>
          <div className="mt-auto flex flex-wrap items-center gap-1 pt-2.5">
            <Button size="sm" onClick={handleOpen}>
              {text.action}
              {intro.external && <IconArrowUpRight data-icon="inline-end" />}
            </Button>
            <Button size="sm" variant="ghost-secondary" onClick={handleNever}>
              {i18n.t("siteIntro.neverShow")}
            </Button>
          </div>
        </div>
        <Button
          variant="ghost-secondary"
          size="icon-xs"
          aria-label={i18n.t("siteIntro.close")}
          className="absolute top-2 right-2"
          onClick={() => finish("close")}
        >
          <IconX />
        </Button>
      </div>
    </aside>
  )
}
