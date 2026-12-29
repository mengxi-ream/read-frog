import { Link } from "react-router"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { useReviewDueCount } from "@/hooks/use-review-due-count"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { ConfigItem } from "../../components/config-item"
import { ConfigSection } from "../../components/config-section"
import { PageLayout } from "../../components/page-layout"
import { WebsiteLink } from "../../components/website-link"
import { NotebasePreview } from "./notebase-preview"

/** Another settings page, as a button. */
function PageLink({ to, children }: { to: string; children: string }) {
  return (
    <Link to={to} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
      {children}
    </Link>
  )
}

/** Today's count when there are cards to review; one line for every other case, guests included. */
function reviewDescription(count: number) {
  if (count === 0) return i18n.t("options.notebase.review.description")
  return i18n.t(
    count === 1 ? "options.notebase.review.dueOne" : "options.notebase.review.dueOther",
    [count],
  )
}

/**
 * Notebases live on the website, so the page leads there: into today's review, which takes the
 * cards of every notebase that isn't asleep together, and to the notebases themselves. Below, the
 * two ways words get into a notebase: saving from a selection, and an AI assistant connected over
 * MCP.
 */
export function NotebasePage() {
  const dueCount = useReviewDueCount()

  return (
    <PageLayout
      title={i18n.t("options.notebase.title")}
      description={i18n.t("options.notebase.pageDescription")}
      innerClassName="flex flex-col gap-10"
    >
      <NotebasePreview />
      <ConfigSection id="notebase-yours" title={i18n.t("options.notebase.yours.title")}>
        <ConfigItem
          id="notebase-review"
          title={i18n.t("options.notebase.review.title")}
          description={reviewDescription(dueCount)}
        >
          <WebsiteLink path="/review">{i18n.t("options.notebase.review.start")}</WebsiteLink>
        </ConfigItem>
        <ConfigItem
          id="notebase-manage"
          title={i18n.t("options.notebase.manage.title")}
          description={i18n.t("options.notebase.manage.description")}
        >
          <WebsiteLink path="/home">{i18n.t("options.notebase.manage.open")}</WebsiteLink>
        </ConfigItem>
      </ConfigSection>
      <ConfigSection id="notebase-save" title={i18n.t("options.notebase.save.title")}>
        <ConfigItem
          title={i18n.t("options.notebase.save.selection.title")}
          description={i18n.t("options.notebase.save.selection.description")}
        >
          <PageLink to="/custom-actions">
            {i18n.t("options.selectionToolbar.customActions.title")}
          </PageLink>
        </ConfigItem>
        <ConfigItem
          title={i18n.t("options.notebase.save.assistant.title")}
          description={i18n.t("options.notebase.save.assistant.description")}
        >
          <PageLink to="/mcp">{i18n.t("options.mcp.title")}</PageLink>
        </ConfigItem>
      </ConfigSection>
    </PageLayout>
  )
}
