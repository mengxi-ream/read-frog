import type { ToolEffect, ToolPermission } from "@/utils/chat/permissions"
import type { ChatToolSummary } from "@/utils/chat/types"
import { useQuery } from "@tanstack/react-query"
import { useAtom } from "jotai"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/base-ui/select"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { defaultToolPermission, TOOL_PERMISSIONS, toolPermission } from "@/utils/chat/permissions"
import { chatToolTitle } from "@/utils/chat/tool-titles"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { ConfigItem } from "../../components/config-item"
import { ConfigSection } from "../../components/config-section"
import { PageLayout } from "../../components/page-layout"
import { SELECT_CONTENT_PROPS } from "../../components/select-content-props"

export const CHAT_TOOLS_SECTION_ID = "chat-tools"

/** The groups the tools are listed in: the ones that wait for the user first. */
const EFFECTS: readonly ToolEffect[] = ["change", "create", "read"]

function permissionLabel(permission: ToolPermission, effect: ToolEffect): string {
  const label = i18n.t(`options.chat.tools.permission.${permission}`)
  return permission === defaultToolPermission(effect)
    ? i18n.t("options.chat.tools.byDefault", [label])
    : label
}

function ToolRow({ tool }: { tool: ChatToolSummary }) {
  const [chat, setChat] = useAtom(configFieldsAtomMap.chat)
  const title = chatToolTitle(tool.name, tool.title)
  const permission = toolPermission(tool.name, tool.effect, chat.toolPermissions)

  return (
    <ConfigItem title={title}>
      <Select
        value={permission}
        onValueChange={(value: ToolPermission | null) => {
          if (!value) return
          void setChat((current) => ({
            toolPermissions: { ...current.toolPermissions, [tool.name]: value },
          }))
        }}
      >
        <SelectTrigger size="sm" aria-label={title}>
          <SelectValue render={<span />}>{permissionLabel(permission, tool.effect)}</SelectValue>
        </SelectTrigger>
        <SelectContent {...SELECT_CONTENT_PROPS}>
          <SelectGroup>
            {TOOL_PERMISSIONS.map((option) => (
              <SelectItem key={option} value={option}>
                {permissionLabel(option, tool.effect)}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </ConfigItem>
  )
}

/**
 * Chat in the side panel: for each tool its model can use, whether a call
 * runs, waits for the user, or the model is not given the tool. The notebook
 * tools are the ones the server offers the account signed in, so the list is
 * asked of the background.
 */
export function ChatPage() {
  const { data: catalog, isPending } = useQuery({
    queryKey: ["chat-tools"],
    queryFn: async () => await sendMessage("chatTools", undefined),
  })
  const tools = catalog?.tools ?? []
  const hasNotebookTools = tools.some((tool) => tool.source === "notebook")
  const note = isPending
    ? i18n.t("options.chat.tools.loading")
    : catalog?.notebooksUnreachable
      ? i18n.t("options.chat.tools.unreachable")
      : !hasNotebookTools
        ? i18n.t("options.chat.tools.signedOut")
        : null

  return (
    <PageLayout
      title={i18n.t("options.chat.title")}
      description={i18n.t("options.chat.description")}
      innerClassName="flex flex-col gap-10"
    >
      <ConfigSection id={CHAT_TOOLS_SECTION_ID} title={i18n.t("options.chat.tools.title")}>
        <p className="-mt-2 text-[13px] leading-[18px] text-pretty text-muted-foreground">
          {i18n.t("options.chat.tools.description")}
        </p>
        {EFFECTS.map((effect) => {
          const group = tools.filter((tool) => tool.effect === effect)
          if (group.length === 0) return null
          return (
            <div key={effect} className="flex flex-col gap-4">
              <h3 className="text-xs font-medium text-muted-foreground">
                {i18n.t(`options.chat.tools.effect.${effect}`)}
              </h3>
              {group.map((tool) => (
                <ToolRow key={tool.name} tool={tool} />
              ))}
            </div>
          )
        })}
        {note && <p className="text-[13px] leading-[18px] text-muted-foreground">{note}</p>}
      </ConfigSection>
    </PageLayout>
  )
}
