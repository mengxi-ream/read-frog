import type { ToolEffect, ToolPermission } from "@/utils/chat/permissions"
import type { ChatToolSummary } from "@/utils/chat/types"
import { useQuery } from "@tanstack/react-query"
import { useAtom } from "jotai"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/base-ui/tabs"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { defaultToolPermission, TOOL_PERMISSIONS, toolPermission } from "@/utils/chat/permissions"
import { chatToolTitle } from "@/utils/chat/tool-titles"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { ConfigItem } from "../../components/config-item"
import { ConfigSection } from "../../components/config-section"
import { PageLayout } from "../../components/page-layout"
import { ChatPreview } from "./chat-preview"

export const CHAT_TOOLS_SECTION_ID = "chat-tools"

/** The groups the tools are listed in: the ones that wait for the user first. */
const EFFECTS: readonly ToolEffect[] = ["change", "create", "read"]

const permissionLabel = (permission: ToolPermission) =>
  i18n.t(`options.chat.tools.permission.${permission}`)

/** A tool and its setting, picked with one click: every choice is in sight. */
function ToolRow({ tool }: { tool: ChatToolSummary }) {
  const [chat, setChat] = useAtom(configFieldsAtomMap.chat)
  const title = chatToolTitle(tool.name, tool.title)
  const permission = toolPermission(tool.name, tool.effect, chat.toolPermissions)

  return (
    <ConfigItem title={title}>
      <Tabs
        value={permission}
        onValueChange={(value: ToolPermission) => {
          void setChat((current) => ({
            toolPermissions: { ...current.toolPermissions, [tool.name]: value },
          }))
        }}
      >
        <TabsList
          aria-label={title}
          className="max-w-full max-lg:group-data-horizontal/tabs:h-auto max-lg:group-data-horizontal/tabs:min-h-8"
        >
          {TOOL_PERMISSIONS.map((option) => (
            <TabsTrigger
              key={option}
              value={option}
              className="px-2.5 max-lg:h-auto max-lg:flex-auto max-lg:self-stretch max-lg:whitespace-normal"
            >
              {permissionLabel(option)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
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
      <ChatPreview />
      <ConfigSection id={CHAT_TOOLS_SECTION_ID} title={i18n.t("options.chat.tools.title")}>
        <p className="-mt-2 text-[13px] leading-[18px] text-pretty text-muted-foreground">
          {i18n.t("options.chat.tools.description")}
        </p>
        {EFFECTS.map((effect) => {
          const group = tools.filter((tool) => tool.effect === effect)
          if (group.length === 0) return null
          return (
            <div key={effect} className="flex flex-col gap-4">
              {/* Every tool of a group has the same default. */}
              <h3 className="text-xs font-medium text-muted-foreground">
                {i18n.t(`options.chat.tools.effect.${effect}`)}
                <span className="font-normal">
                  {` · ${i18n.t("options.chat.tools.defaultIs", [permissionLabel(defaultToolPermission(effect))])}`}
                </span>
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
