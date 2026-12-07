import { Icon } from "@/components/icon"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/base-ui/empty"
import { i18n } from "@/utils/i18n"
import { SidePanelToolHeader } from "./tool-header"

/** A tool on the rail that isn't built yet. */
export function ComingSoonTool({
  title,
  icon,
  description,
}: {
  title: string
  icon: string
  description: string
}) {
  return (
    <>
      <SidePanelToolHeader title={title} />
      <Empty className="px-4">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Icon icon={icon} className="size-6" />
          </EmptyMedia>
          <EmptyTitle>{i18n.t("sidePanel.comingSoon")}</EmptyTitle>
          <EmptyDescription>{description}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </>
  )
}
