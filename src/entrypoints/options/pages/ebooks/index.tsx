import { Link } from "react-router"
import { buttonVariants } from "@/components/ui/base-ui/button"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { ConfigItem } from "../../components/config-item"
import { ConfigSection } from "../../components/config-section"
import { PageLayout } from "../../components/page-layout"
import { EbookPreview } from "./ebook-preview"
import { LibrarySection } from "./library-section"

/**
 * Ebooks are read on the website, so the page leads there: back into the book being read, or
 * into the reader to upload one. Translation in the reader is the extension's page translation
 * and selection tools at work, so its settings stay on the Web Pages page; this one only says so.
 */
export function EbooksPage() {
  return (
    <PageLayout
      title={i18n.t("options.ebooks.title")}
      description={i18n.t("options.ebooks.pageDescription")}
      innerClassName="flex flex-col gap-10"
    >
      <EbookPreview />
      <LibrarySection />
      <ConfigSection id="ebook-translation" title={i18n.t("options.ebooks.translation.title")}>
        <ConfigItem description={i18n.t("options.ebooks.translation.description")}>
          <Link
            to="/page-translation"
            className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
          >
            {i18n.t("options.translation.title")}
          </Link>
        </ConfigItem>
      </ConfigSection>
    </PageLayout>
  )
}
