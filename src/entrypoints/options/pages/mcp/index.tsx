import type { ReactNode } from "react"
import { MCP_BASE_PATH } from "@read-frog/definitions"
import { IconCheck, IconCopy, IconExternalLink } from "@tabler/icons-react"
import { useRef } from "react"
import { useCopyFeedback } from "@/components/built-in-ai-request-id"
import ProviderIcon from "@/components/provider-icon"
import { useTheme } from "@/components/providers/theme-provider"
import { Button, buttonVariants } from "@/components/ui/base-ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/base-ui/input-group"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/base-ui/item"
import { env } from "@/env"
import { CHATGPT_DIRECTORY_URL, CLAUDE_DIRECTORY_URL } from "@/utils/constants/mcp"
import { i18n } from "@/utils/i18n"
import { getLobeIconsCDNUrlFn } from "@/utils/logo"
import { cn } from "@/utils/styles/utils"
import { ConfigItem } from "../../components/config-item"
import { ConfigSection } from "../../components/config-section"
import { PageLayout } from "../../components/page-layout"
import { WebsiteLink } from "../../components/website-link"
import { McpPreview } from "./mcp-preview"

/** The address every MCP client connects to. */
export const MCP_SERVER_URL = new URL(MCP_BASE_PATH, env.WXT_API_URL).href

/** A client's logo and name, the logo treated as the API providers page treats a provider's. */
function ClientTitle({ iconSlug, name }: { iconSlug: string; name: string }) {
  const { theme } = useTheme()
  return (
    <span className="flex items-center gap-2">
      <ProviderIcon logo={getLobeIconsCDNUrlFn(iconSlug)(theme)} size="sm" />
      {name}
    </span>
  )
}

/** A button that opens a page outside Read Frog in a new tab, styled like `WebsiteLink`. */
function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
    >
      <IconExternalLink />
      {children}
    </a>
  )
}

/**
 * The address, selected whole when the field gets focus, beside a copy button. Safari ends the
 * click that focused the field by collapsing that selection to a caret, so the mouseup of that one
 * click is cancelled; later clicks place the caret as usual.
 */
function ServerUrlField() {
  const { copied, copy } = useCopyFeedback()
  const focusedByMouse = useRef(false)
  return (
    <InputGroup>
      <InputGroupInput
        readOnly
        value={MCP_SERVER_URL}
        aria-label={i18n.t("options.mcp.connect.other.serverUrl")}
        className="font-mono text-[12.5px]"
        onMouseDown={(event) => {
          focusedByMouse.current = document.activeElement !== event.currentTarget
        }}
        onFocus={(event) => event.currentTarget.select()}
        onMouseUp={(event) => {
          if (!focusedByMouse.current) return
          focusedByMouse.current = false
          event.preventDefault()
        }}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          size="icon-xs"
          aria-label={i18n.t(copied ? "action.copied" : "action.copy")}
          onClick={() => copy(MCP_SERVER_URL)}
        >
          {copied ? <IconCheck /> : <IconCopy />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  )
}

/**
 * Each prompt with every permission it needs, in the words the website's consent page uses. Saving
 * also reads notebases: new notes go into a notebase by id, with values keyed by its field ids, and
 * a write permission only covers reading its own group.
 */
const PROMPTS = [
  {
    prompt: "options.mcp.prompts.saveWords",
    grants: ["options.mcp.prompts.grants.notebasesRead", "options.mcp.prompts.grants.notesWrite"],
  },
  { prompt: "options.mcp.prompts.quiz", grants: ["options.mcp.prompts.grants.notesRead"] },
  { prompt: "options.mcp.prompts.dueToday", grants: ["options.mcp.prompts.grants.studyRead"] },
] as const

function PromptRow({ prompt, grants }: (typeof PROMPTS)[number]) {
  const { copied, copy } = useCopyFeedback()
  const text = i18n.t(prompt)
  // Not formatUiList: its "and" (y, 및) would run into the "and" inside the labels themselves.
  const needed = grants
    .map((grant) => i18n.t(grant))
    .join(i18n.t("options.mcp.prompts.grantSeparator"))
  return (
    <Item variant="muted" size="sm">
      <ItemContent className="min-w-0">
        <ItemTitle className="font-normal">{text}</ItemTitle>
        <ItemDescription className="text-xs">
          {i18n.t("options.mcp.prompts.needs", [needed])}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={i18n.t(copied ? "action.copied" : "action.copy")}
          onClick={() => copy(text)}
        >
          {copied ? <IconCheck /> : <IconCopy />}
        </Button>
      </ItemActions>
    </Item>
  )
}

/**
 * Read Frog's MCP server, for readers who don't know it is there: what it does, how to connect
 * ChatGPT, Claude or another client, and what to ask once connected. The connections themselves
 * are managed on the website.
 */
export function McpPage() {
  return (
    <PageLayout
      title={i18n.t("options.mcp.title")}
      description={i18n.t("options.mcp.pageDescription")}
      innerClassName="flex flex-col gap-10"
    >
      <McpPreview />
      <ConfigSection id="mcp-connect" title={i18n.t("options.mcp.connect.title")}>
        <ConfigItem
          title={<ClientTitle iconSlug="openai" name="ChatGPT" />}
          description={i18n.t("options.mcp.connect.chatgpt.description")}
        >
          <ExternalLink href={CHATGPT_DIRECTORY_URL}>
            {i18n.t("options.mcp.connect.chatgpt.action")}
          </ExternalLink>
        </ConfigItem>
        <ConfigItem
          title={<ClientTitle iconSlug="claude-color" name="Claude" />}
          description={i18n.t("options.mcp.connect.claude.description")}
        >
          <ExternalLink href={CLAUDE_DIRECTORY_URL}>
            {i18n.t("options.mcp.connect.claude.action")}
          </ExternalLink>
        </ConfigItem>
        <ConfigItem
          id="mcp-other-clients"
          title={<ClientTitle iconSlug="mcp" name={i18n.t("options.mcp.connect.other.title")} />}
          description={i18n.t("options.mcp.connect.other.description")}
          orientation="vertical"
        >
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <ServerUrlField />
            </div>
            <WebsiteLink path="/docs/mcp/connect">
              {i18n.t("options.mcp.connect.other.guide")}
            </WebsiteLink>
          </div>
        </ConfigItem>
      </ConfigSection>
      <ConfigSection
        id="mcp-prompts"
        title={i18n.t("options.mcp.prompts.title")}
        contentClassName="gap-2"
      >
        {PROMPTS.map((row) => (
          <PromptRow key={row.prompt} {...row} />
        ))}
        <div className="pt-2">
          <WebsiteLink path="/docs/mcp/recipes">{i18n.t("options.mcp.prompts.more")}</WebsiteLink>
        </div>
      </ConfigSection>
      <ConfigSection id="mcp-manage" title={i18n.t("options.mcp.manage.title")}>
        <ConfigItem description={i18n.t("options.mcp.manage.description")}>
          <WebsiteLink path="/mcp">{i18n.t("options.mcp.manage.open")}</WebsiteLink>
        </ConfigItem>
      </ConfigSection>
    </PageLayout>
  )
}
